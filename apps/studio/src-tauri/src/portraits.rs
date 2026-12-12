use super::{B64, Engine, Native, Result, State, bytes, png, sanitize};
use reqwest::multipart::{Form, Part};
use std::time::Duration;

#[tauri::command]
pub async fn save_portrait(image: String) -> Result<bool> {
    let data = png(&sanitize(&bytes(&image, 8 * 1024 * 1024)?)?)?;
    let path = rfd::AsyncFileDialog::new()
        .set_title("Save generated portrait")
        .add_filter("PNG image", &["png"])
        .set_file_name("portrait.png")
        .save_file()
        .await;
    let Some(file) = path else { return Ok(false) };
    if file.path().extension().is_none_or(|e| e != "png") {
        return Err("PNG_EXTENSION".into());
    }
    super::atomic(file.path(), &data)?;
    Ok(true)
}

fn instruction(kind: &str, changes: &str) -> Result<String> {
    let pose = match kind {
        "Enhance" => {
            "Produce a faithful studio portrait. Correct lighting, colour cast, noise and the background only. No beauty retouching. Face directly towards the viewer with eyes open and lips relaxed and closed."
        }
        "Custom" => {
            "Make only the appearance changes requested below. Use a straight-on portrait, open eyes and gently closed lips."
        }
        "Left" => {
            "Turn the head about 35 degrees so the nose points towards the left side of the image. Keep a neutral expression."
        }
        "Right" => {
            "Turn the head about 35 degrees so the nose points towards the right side of the image. Keep a neutral expression."
        }
        "Smile" => {
            "Turn directly to camera. Give a natural friendly smile with upper teeth visible."
        }
        "Vowel O" => {
            "Turn directly to camera. Form the vowel O with rounded lips and a slightly open jaw."
        }
        "Listening" => {
            "Look attentive, relaxed and listening, facing the viewer with slightly raised eyebrows."
        }
        "Blink" => {
            "Show a natural blink with both eyelids fully closed. Keep a neutral expression, facing the viewer."
        }
        _ => return Err("POSE".into()),
    };
    let changes = changes.trim();
    if (kind == "Custom") == changes.is_empty()
        || changes.chars().count() > 800
        || changes.contains('\0')
    {
        return Err("PROMPT".into());
    }
    let mut prompt = format!(
        "Return one photorealistic head-and-shoulders photograph of this same person. The first photo defines their appearance. Use any additional views only to resolve uncertain features. Preserve identity, age, asymmetries, freckles, skin texture, bone structure, hair, eye colour and accessories except where explicitly changed. Keep the entire head and hair in frame, centre the face, use soft even light and a plain neutral backdrop. No collage, text or watermark. {pose}"
    );
    if !changes.is_empty() {
        prompt.push_str("\nRequested appearance changes:\n");
        prompt.push_str(changes)
    }
    Ok(prompt)
}
fn request_form(images: Vec<String>, model: &str, prompt: String) -> Result<Form> {
    if !(1..=4).contains(&images.len())
        || images.iter().map(String::len).sum::<usize>() > 32 * 1024 * 1024
    {
        return Err("SIZE".into());
    }
    let mut form = Form::new()
        .text("model", model.to_owned())
        .text("n", "1")
        .text("size", "1024x1024")
        .text("quality", "high")
        .text("prompt", prompt);
    if model.starts_with("gpt-image-1.5") {
        form = form.text("input_fidelity", "high");
    }
    for (index, image) in images.iter().enumerate() {
        let data = png(&sanitize(&bytes(image, 8 * 1024 * 1024)?)?)?;
        let part = Part::bytes(data)
            .file_name(format!("reference-{index}.png"))
            .mime_str("image/png")
            .map_err(|_| "IMAGE")?;
        form = form.part("image[]", part)
    }
    Ok(form)
}

#[tauri::command]
pub async fn prepare_portrait(
    native: State<'_, Native>,
    images: Vec<String>,
    kind: String,
    changes: String,
) -> Result<String> {
    let settings = native
        .settings
        .as_ref()
        .filter(|s| !s.key.is_empty() && !s.model.is_empty())
        .ok_or("EDIT_DISABLED")?;
    let prompt = instruction(&kind, &changes)?;
    let count = images.len();
    let form = request_form(images, &settings.model, prompt)?;
    let message = format!(
        "Send {count} selected image(s) and the {} instructions to OpenAI using {}? This creates one paid image. Only continue with the subject’s permission.\n\n{}",
        kind, settings.model, changes
    );
    let approved = rfd::AsyncMessageDialog::new()
        .set_title("Confirm OpenAI image edit")
        .set_description(message)
        .set_buttons(rfd::MessageButtons::OkCancel)
        .show()
        .await;
    if approved != rfd::MessageDialogResult::Ok {
        return Err("CANCELLED".into());
    }
    let mut response = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "REQUEST")?
        .post("https://api.openai.com/v1/images/edits")
        .bearer_auth(&settings.key)
        .multipart(form)
        .send()
        .await
        .map_err(|e| if e.is_timeout() { "TIMEOUT" } else { "REQUEST" })?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            401 | 403 => "ACCESS",
            429 => "QUOTA",
            400 | 404 => "REJECTED",
            _ => "PROVIDER",
        }
        .into());
    }
    let mut data = vec![];
    while let Some(chunk) = response.chunk().await.map_err(|_| "PROVIDER")? {
        if data.len() + chunk.len() > 28 * 1024 * 1024 {
            return Err("SIZE".into());
        }
        data.extend(chunk)
    }
    let json: serde_json::Value = serde_json::from_slice(&data).map_err(|_| "PROVIDER")?;
    let encoded = json["data"][0]["b64_json"].as_str().ok_or("PROVIDER")?;
    Ok(B64.encode(png(&sanitize(&bytes(encoded, 20 * 1024 * 1024)?)?)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separate_edits() {
        let prompt = instruction("Enhance", "").unwrap();
        assert!(prompt.contains("Preserve identity"));
        assert!(instruction("Smile", "change hair").is_err());
        assert!(instruction("Enhance", "change hair").is_err());
        assert!(instruction("Custom", "   ").is_err());
        assert!(instruction("Custom", &"a".repeat(801)).is_err());
        assert!(
            instruction("Custom", "add glasses")
                .unwrap()
                .contains("add glasses")
        );
        for k in ["Left", "Right", "Smile", "Vowel O", "Listening", "Blink"] {
            assert!(instruction(k, "").is_ok())
        }
        assert!(instruction("Invalid", "").is_err())
    }
    #[test]
    fn photo_bounds() {
        assert!(request_form(vec![], "example", "test".into()).is_err());
        assert!(request_form(vec![String::new(); 5], "example", "test".into()).is_err());
        assert!(request_form(vec!["broken".into()], "example", "test".into()).is_err());
    }
}
