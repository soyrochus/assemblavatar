//! Sparse multi-view fitter for the original Assemblavatar bust.
//! Coordinates are measured in image pixels, projected with a scaled orthographic camera.
use serde::{Deserialize, Serialize};
pub type Point = [f64; 2];
// Left and right in screen space. Nose, lip corners, chin and cheeks.
pub type Marks = [Point; 9];
#[derive(Clone, Serialize, Deserialize)]
pub struct View {
    pub marks: Marks,
    pub yaw: f64,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Shape {
    pub width: f64,
    pub length: f64,
    pub eyes: f64,
    pub mouth: f64,
    pub nose: f64,
    pub depth: f64,
}
#[derive(Serialize)]
pub struct Solution {
    #[serde(flatten)]
    pub shape: Shape,
    pub residuals: Vec<f64>,
    pub iterations: u32,
}
fn dist(a: Point, b: Point) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}
impl View {
    pub fn verify(&self) -> Result<(), String> {
        let m = self.marks;
        if !self.yaw.is_finite()
            || self.yaw.abs() > 65.0
            || m.iter().flatten().any(|v| !v.is_finite())
            || m[1][0] <= m[0][0]
            || m[4][0] <= m[3][0]
            || m[7][0] <= m[6][0]
            || self.scale() < 28.
            || m[5][1] <= m[2][1]
            || m[2][1] <= self.center()[1]
            || m[8][1] >= self.center()[1]
        {
            return Err("LOW_CONFIDENCE".into());
        }
        Ok(())
    }
    pub fn center(&self) -> Point {
        let m = self.marks;
        [(m[0][0] + m[1][0]) * 0.5, (m[0][1] + m[1][1]) * 0.5]
    }
    pub fn scale(&self) -> f64 {
        self.marks[5][1] - self.center()[1]
    }
    pub fn screen(&self, x: f64, y: f64) -> Point {
        let [cx, cy] = self.center();
        let l = self.marks[0];
        let r = self.marks[1];
        let roll = (r[1] - l[1]).atan2(r[0] - l[0]);
        [
            cx + (x * roll.cos() + y * roll.sin()) * self.scale(),
            cy + (x * roll.sin() - y * roll.cos()) * self.scale(),
        ]
    }
    pub fn predict(&self, s: &Shape) -> Marks {
        let t = self.yaw.to_radians();
        let project = |x: f64, y: f64, z: f64| {
            self.screen(
                (x * s.width * t.cos() + (z - 0.72) * s.depth * t.sin()) / s.length,
                y - 0.021,
            )
        };
        let eye = 0.309 * s.eyes;
        let lip = 0.259 * s.mouth;
        [
            project(-eye, 0.021, 0.72),
            project(eye, 0.021, 0.72),
            project(0., -0.18, 0.77 + 0.18 * s.nose),
            project(-lip, -0.46, 0.69),
            project(lip, -0.46, 0.69),
            project(0., -0.979, 0.09),
            project(-0.80, -0.14, 0.12),
            project(0.80, -0.14, 0.12),
            project(0., 0.82, 0.57),
        ]
    }
    pub fn errors(&self, s: &Shape) -> Vec<f64> {
        self.predict(s)
            .iter()
            .zip(self.marks)
            .map(|(p, q)| dist(*p, q) / self.scale())
            .collect()
    }
    pub fn score(&self, s: &Shape) -> f64 {
        let m = self.marks;
        let diag = dist(m[7], m[6]).hypot(dist(m[8], m[5]));
        let p = self.predict(s);
        [2, 3, 4, 6, 7, 8]
            .iter()
            .map(|&i| dist(p[i], m[i]) / diag)
            .sum::<f64>()
            / 6.
    }
}
fn shape(x: [f64; 5]) -> Shape {
    // The monocular gauge is fixed by keeping width * length equal to one.
    Shape {
        width: x[0],
        length: 1. / x[0],
        eyes: x[1],
        mouth: x[2],
        nose: x[3],
        depth: x[4],
    }
}
pub fn solve(views: &[View], cancel: &dyn Fn() -> bool) -> Result<Solution, String> {
    if views.is_empty() || views.len() > 8 || views[0].yaw != 0. {
        return Err("FRONT_REQUIRED".into());
    }
    for view in views {
        view.verify()?
    }
    let loss = |x: [f64; 5]| {
        let s = shape(x);
        let prior = x.iter().map(|v| (v - 1.).powi(2)).sum::<f64>() * 0.006;
        prior
            + views
                .iter()
                .map(|v| {
                    v.errors(&s)
                        .iter()
                        .map(|e| if *e < 0.08 { e * e } else { 0.16 * e - 0.0064 })
                        .sum::<f64>()
                })
                .sum::<f64>()
                / views.len() as f64
    };
    let mut x = [1.; 5];
    let mut step = 0.06;
    let bounds = [0.13, 0.20, 0.26, 0.33, 0.20];
    let mut iterations = 0;
    while step > 0.0005 && iterations < 70 {
        if cancel() {
            return Err("CANCELLED".into());
        }
        let before = loss(x);
        for i in 0..5 {
            for sign in [-1., 1.] {
                let mut next = x;
                next[i] = (next[i] + step * sign).clamp(1. - bounds[i], 1. + bounds[i]);
                if loss(next) < loss(x) {
                    x = next
                }
            }
        }
        iterations += 1;
        if before - loss(x) < 1e-8 {
            step *= 0.5
        }
    }
    let s = shape(x);
    Ok(Solution {
        residuals: views.iter().map(|v| v.score(&s)).collect(),
        shape: s,
        iterations,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    fn front() -> View {
        View {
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
        }
    }
    #[test]
    fn stable() {
        let v = front();
        let s = solve(&[v.clone()], &|| false).unwrap();
        assert!(s.residuals[0] < 0.03);
        let mut side = v.clone();
        side.yaw = 40.;
        side.marks = side.predict(&s.shape);
        assert!(side.score(&s.shape) < 0.0001);
        assert!(solve(&[v, side], &|| false).unwrap().residuals[1] < 0.03)
    }
    #[test]
    fn cancel() {
        assert!(solve(&[front()], &|| true).is_err());
        let mut v = front();
        v.marks[5] = v.marks[0];
        assert!(solve(&[v], &|| false).is_err())
    }
}
