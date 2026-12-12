pub use av_geometry::{Shape, View};
use av_geometry::{Solution, solve};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, RgbImage, imageops::FilterType};
use serde::Serialize;
use std::io::Cursor;
pub fn sanitize(bytes: &[u8]) -> Result<RgbImage, String> {
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("IMAGE_SIZE".into());
    }
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "IMAGE")?;
    if !matches!(reader.format(), Some(ImageFormat::Jpeg | ImageFormat::Png)) {
        return Err("IMAGE_FORMAT".into());
    }
    let mut decoder = reader.into_decoder().map_err(|_| "IMAGE")?;
    let (w, h) = decoder.dimensions();
    if w as u64 * h as u64 > 24000000 || w.min(h) < 100 {
        return Err("IMAGE_SIZE".into());
    }
    let orientation = decoder.orientation().map_err(|_| "IMAGE")?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(|_| "IMAGE")?;
    image.apply_orientation(orientation);
    if w.max(h) > 1200 {
        image = image.resize(1200, 1200, FilterType::Triangle)
    }
    Ok(image.into_rgb8())
}
pub fn png(im: &RgbImage) -> Result<Vec<u8>, String> {
    let mut data = Cursor::new(Vec::new());
    im.write_to(&mut data, ImageFormat::Png)
        .map_err(|_| "ENCODE")?;
    Ok(data.into_inner())
}
fn color(im: &RgbImage, x: f64, y: f64, r: i32) -> [u8; 3] {
    let mut rgb = [0u32; 3];
    let mut n = 0;
    for dx in -r..=r {
        for dy in -r..=r {
            if let Some(p) = im.get_pixel_checked(
                (x.round() as i32 + dx) as u32,
                (y.round() as i32 + dy) as u32,
            ) {
                for i in 0..3 {
                    rgb[i] += p[i] as u32
                }
                n += 1;
            }
        }
    }
    rgb.map(|sum| (sum / n.max(1)) as u8)
}
fn hex(rgb: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2])
}
#[derive(Serialize)]
pub struct Fit {
    #[serde(flatten)]
    pub result: Solution,
    pub skin: String,
    pub hair: String,
    pub iris: String,
    pub atlas: Vec<u8>,
}
pub trait Provider {
    fn fit(&self, im: &RgbImage, views: &[View], cancel: &dyn Fn() -> bool) -> Result<Fit, String>;
}
pub struct LocalBust;
impl Provider for LocalBust {
    fn fit(&self, im: &RgbImage, views: &[View], cancel: &dyn Fn() -> bool) -> Result<Fit, String> {
        let result = solve(views, cancel)?;
        let v = &views[0];
        for [x, y] in v.marks {
            if x < 0. || y < 0. || x >= im.width() as f64 || y >= im.height() as f64 {
                return Err("MARKS".into());
            }
        }
        let radius = (v.scale() / 45.).round().max(1.) as i32;
        let at = |x: f64, y: f64| {
            let [a, b] = v.screen(x * result.shape.width / result.shape.length, y - 0.021);
            color(im, a, b, radius)
        };
        let l = at(-0.39, -0.23);
        let r = at(0.39, -0.23);
        let skin = [0, 1, 2].map(|i| ((l[i] as u16 + r[i] as u16) / 2) as u8);
        let hair = at(0., 0.93);
        let [ex, ey] = v.marks[0];
        let iris = color(im, ex, ey, radius / 2);
        // A sparse, low-pass colour atlas confined to skin. Discard occluded features.
        let mut atlas = vec![];
        for row in 0..=44 {
            if cancel() {
                return Err("CANCELLED".into());
            }
            for col in 0..33 {
                let x = col as f64 / 20. - 0.8;
                let y = row as f64 / 20. - 1.;
                let mut c = skin;
                if (x / 0.64).powi(2) + (y / 0.78).powi(2) < 1.
                    && !(y.abs() < 0.17 && x.abs() > 0.14)
                    && !((y + 0.48).abs() < 0.15 && x.abs() < 0.4)
                {
                    let sample = at(x, y);
                    c = [0, 1, 2].map(|i| {
                        sample[i].clamp(skin[i].saturating_sub(32), skin[i].saturating_add(32))
                    });
                }
                atlas.extend(c)
            }
        }
        Ok(Fit {
            result,
            atlas,
            skin: hex(skin),
            hair: hex(hair),
            iris: hex(iris),
        })
    }
}
pub fn evaluate(view: View, shape: Shape) -> Result<f64, String> {
    view.verify()?;
    Ok(view.score(&shape))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn image_roundtrip() {
        let mut img = RgbImage::new(280, 320);
        for p in img.pixels_mut() {
            p.0 = [110, 85, 54]
        }
        let clean = sanitize(&png(&img).unwrap()).unwrap();
        assert_eq!(clean, img);
        assert!(sanitize(b"invalid").is_err());
        let view = View {
            yaw: 0.,
            marks: [
                [110., 150.],
                [190., 150.],
                [150., 177.],
                [115., 212.],
                [185., 212.],
                [150., 280.],
                [47., 174.],
                [253., 174.],
                [150., 51.],
            ],
        };
        let fit = LocalBust.fit(&clean, &[view], &|| false).unwrap();
        assert_eq!(fit.atlas.len(), 33 * 45 * 3);
        assert_eq!(fit.skin, "#6e5536")
    }
}
