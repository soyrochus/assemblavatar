#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod projects;
use av_reconstruction::{LocalBust, Provider, Shape, View, png, sanitize};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use projects::*;
use serde::Serialize;
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{Manager, State};
struct Native {
    settings: Option<av_config::Settings>,
    job: Mutex<Option<(String, Arc<AtomicBool>)>>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Public {
    lookahead_ms: u32,
    editing: bool,
    valid: bool,
    smoke: bool,
}
#[tauri::command]
fn capabilities(native: State<'_, Native>) -> Public {
    let cfg = native.settings.as_ref();
    Public {
        valid: cfg.is_some(),
        smoke: cfg!(feature = "smoke"),
        lookahead_ms: cfg.map_or(80, |c| c.delay),
        editing: cfg.is_some_and(|c| !c.key.is_empty() && !c.model.is_empty()),
    }
}
fn bytes(data: &str, limit: usize) -> Result<Vec<u8>> {
    if data.len() > limit * 4 / 3 + 4 {
        return Err("SIZE".into());
    }
    B64.decode(data).map_err(|_| "FORMAT".into())
}
#[tauri::command]
async fn fit(
    native: State<'_, Native>,
    job_id: String,
    image: String,
    views: Vec<View>,
) -> Result<av_reconstruction::Fit> {
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut j = native.job.lock().map_err(|_| "BUSY")?;
        if j.is_some() {
            return Err("BUSY".into());
        }
        *j = Some((job_id, flag.clone()))
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        let im = sanitize(&bytes(&image, 20 * 1024 * 1024)?)?;
        LocalBust.fit(&im, &views, &|| flag.load(Ordering::Relaxed))
    })
    .await;
    native.job.lock().map_err(|_| "BUSY")?.take();
    result.map_err(|_| "FIT_FAILED")?
}
#[tauri::command]
fn cancel_job(native: State<'_, Native>, job_id: String) {
    if let Some((id, cancel)) = native.job.lock().unwrap().as_ref() {
        if job_id == *id {
            cancel.store(true, Ordering::Relaxed)
        }
    }
}
#[tauri::command]
fn evaluate(view: View, shape: Shape) -> Result<f64> {
    av_reconstruction::evaluate(view, shape)
}
#[tauri::command]
async fn save_export(data: String) -> Result<bool> {
    let buf = bytes(&data, 33 * 1024 * 1024)?;
    if !buf.starts_with(b"PK\x03\x04") {
        return Err("FORMAT".into());
    }
    let path = rfd::AsyncFileDialog::new()
        .set_title("Export avatar")
        .add_filter("Assemblavatar", &["avatar"])
        .set_file_name("head.avatar")
        .save_file()
        .await;
    if let Some(p) = path {
        if p.path().extension().is_none_or(|e| e != "avatar") {
            return Err("EXTENSION".into());
        }
        atomic(p.path(), &buf)?;
        Ok(true)
    } else {
        Ok(false)
    }
}
#[tauri::command]
async fn edit_expression(native: State<'_, Native>, image: String, pose: String) -> Result<String> {
    let settings = native
        .settings
        .as_ref()
        .filter(|s| !s.key.is_empty() && !s.model.is_empty())
        .ok_or("EDIT_DISABLED")?;
    if !["Smile", "Vowel O", "Listening", "Blink"].contains(&pose.as_str()) {
        return Err("POSE".into());
    }
    let approved=rfd::AsyncMessageDialog::new().set_title("Confirm image processing").set_description(format!("Send this one selected crop to OpenAI to suggest a {pose} expression? This can incur a charge. Confirm the subject has agreed to this upload.")).set_buttons(rfd::MessageButtons::OkCancel).show().await;
    if approved != rfd::MessageDialogResult::Ok {
        return Err("CANCELLED".into());
    }
    let data = png(&sanitize(&bytes(&image, 20 * 1024 * 1024)?)?)?;
    let form=reqwest::multipart::Form::new().text("model",settings.model.clone()).text("n","1")
 .text("prompt",format!("Return one photographic expression reference. Change only the expression to {pose}. Preserve identity, age, geometry, skin and exact camera angle."))
 .part("image",reqwest::multipart::Part::bytes(data).file_name("crop.png").mime_str("image/png").unwrap());
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "REQUEST")?;
    let mut response = client
        .post("https://api.openai.com/v1/images/edits")
        .bearer_auth(&settings.key)
        .multipart(form)
        .send()
        .await
        .map_err(|_| "IMAGE_EDIT_FAILED")?;
    if !response.status().is_success() {
        return Err("IMAGE_EDIT_FAILED".into());
    }
    let mut data = vec![];
    while let Some(chunk) = response.chunk().await.map_err(|_| "IMAGE_EDIT_FAILED")? {
        if data.len() + chunk.len() > 28 * 1024 * 1024 {
            return Err("SIZE".into());
        }
        data.extend(chunk)
    }
    let json: serde_json::Value = serde_json::from_slice(&data).map_err(|_| "PROVIDER")?;
    let encoded = json["data"][0]["b64_json"].as_str().ok_or("PROVIDER")?;
    Ok(B64.encode(png(&sanitize(&bytes(encoded, 20 * 1024 * 1024)?)?)?))
}
#[tauri::command]
fn smoke_result(ok: bool) {
    #[cfg(feature = "smoke")]
    {
        println!("STUDIO_SMOKE={ok}");
        std::process::exit(if ok { 0 } else { 1 })
    }
    #[cfg(not(feature = "smoke"))]
    let _ = ok;
}
fn main() {
    let settings = av_config::load().map_err(|e| eprintln!("{e}")).ok();
    tauri::Builder::default()
        .manage(Native {
            settings,
            job: Mutex::new(None),
        })
        .setup(|app| {
            let lock = Arc::default();
            schedule_expiry(
                app.path().app_local_data_dir()?.join("projects"),
                Arc::clone(&lock),
            );
            app.manage(Store {
                root: app.path().app_local_data_dir()?.join("projects"),
                lock,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            capabilities,
            fit,
            cancel_job,
            evaluate,
            edit_expression,
            save_export,
            list_projects,
            save_project,
            open_project,
            delete_project,
            store_sources,
            load_sources,
            smoke_result
        ])
        .run(tauri::generate_context!())
        .expect("Studio startup failed")
}
