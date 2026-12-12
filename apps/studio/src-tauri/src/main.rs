#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod portraits;
mod projects;
use av_reconstruction::{LocalBust, Provider, Shape, View, png, sanitize};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use portraits::{prepare_portrait, save_portrait};
use projects::*;
use serde::Serialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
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
    image_model: String,
    valid: bool,
    smoke: bool,
}
#[tauri::command]
fn capabilities(native: State<'_, Native>) -> Public {
    let cfg = native.settings.as_ref();
    Public {
        valid: cfg.is_some(),
        image_model: cfg.map_or_else(String::new, |s| s.model.clone()),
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
fn smoke_fixture() -> Result<String> {
    #[cfg(feature = "smoke")]
    {
        let text = include_str!("../../../../specs/docs/Assemblavatar.html");
        let (_, img) = text.split_once("data:image/png;base64,").ok_or("FIXTURE")?;
        return Ok(img
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || "+/=".contains(*c))
            .collect());
    }
    #[cfg(not(feature = "smoke"))]
    Err("DISABLED".into())
}
#[tauri::command]
fn smoke_result(ok: bool, details: Option<String>) {
    #[cfg(feature = "smoke")]
    {
        if let Some(reason) = details {
            println!("SMOKE_FAILURE {reason}");
        }
        println!("STUDIO_SMOKE={ok}");
        std::process::exit(if ok { 0 } else { 1 })
    }
    #[cfg(not(feature = "smoke"))]
    let _ = (ok, details);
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
            prepare_portrait,
            save_portrait,
            save_export,
            list_projects,
            save_project,
            open_project,
            delete_project,
            store_sources,
            load_sources,
            smoke_fixture,
            smoke_result
        ])
        .run(tauri::generate_context!())
        .expect("Studio startup failed")
}
