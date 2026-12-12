use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::State;
use tempfile::NamedTempFile;
use uuid::Uuid;
pub type Result<T> = std::result::Result<T, String>;
pub struct Store {
    pub root: PathBuf,
    pub lock: Arc<Mutex<()>>,
}
fn private(path: &Path) -> Result<()> {
    if path.is_symlink() {
        return Err("UNSAFE_PATH".into());
    }
    fs::create_dir_all(path).map_err(|_| "STORAGE")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(|_| "STORAGE")?;
    }
    Ok(())
}
pub fn atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    if path.is_symlink() {
        return Err("UNSAFE_PATH".into());
    }
    let mut tmp =
        NamedTempFile::new_in(path.parent().ok_or("DIRECTORY")?).map_err(|_| "STORAGE")?;
    tmp.write_all(bytes)
        .and_then(|_| tmp.as_file().sync_all())
        .map_err(|_| "STORAGE")?;
    tmp.persist(path).map_err(|_| "STORAGE")?;
    Ok(())
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub revision: u32,
    pub personal: bool,
}
#[derive(Serialize, Deserialize)]
pub struct Project {
    pub entry: Entry,
    pub version: u32,
    pub package: String,
    pub calibration: serde_json::Value,
    pub consent: Option<String>,
}
fn read<T: serde::de::DeserializeOwned>(p: PathBuf) -> Result<T> {
    if p.is_symlink() || p.metadata().map_err(|_| "MISSING")?.len() > 50 * 1024 * 1024 {
        return Err("BAD_PROJECT".into());
    }
    serde_json::from_slice(&fs::read(p).map_err(|_| "READ")?).map_err(|_| "BAD_PROJECT".into())
}
impl Store {
    fn directory(&self, id: &str) -> Result<PathBuf> {
        private(&self.root)?;
        let uuid = Uuid::parse_str(id).map_err(|_| "PROJECT_ID")?;
        let dir = self.root.join(uuid.to_string());
        if dir.is_symlink() {
            return Err("UNSAFE_PATH".into());
        }
        Ok(dir)
    }
    fn save(&self, mut p: Project) -> Result<Entry> {
        let _guard = self.lock.lock().map_err(|_| "BUSY")?;
        if p.version != 1
            || p.entry.name.trim().is_empty()
            || p.entry.name.chars().count() > 64
            || p.package.len() > 47 * 1024 * 1024
            || p.entry.personal && p.consent.is_none()
        {
            return Err("BAD_PROJECT".into());
        }
        let fresh = p.entry.id.is_empty();
        if fresh {
            p.entry.id = Uuid::new_v4().to_string()
        }
        let base = self.directory(&p.entry.id)?;
        if !fresh {
            let old: Entry = read(base.join("project.json"))?;
            if old.revision != p.entry.revision {
                return Err("REVISION_CONFLICT".into());
            }
        } else {
            private(&base)?;
            p.entry.revision = 0
        }
        p.entry.revision += 1;
        let bytes = serde_json::to_vec(&p).map_err(|_| "PROJECT")?;
        if bytes.len() > 50 * 1024 * 1024 {
            return Err("SIZE".into());
        }
        atomic(&base.join(format!("{}.json", p.entry.revision)), &bytes)?;
        atomic(
            &base.join("project.json"),
            &serde_json::to_vec(&p.entry).unwrap(),
        )?;
        Ok(p.entry)
    }
}
#[tauri::command]
pub fn list_projects(store: State<'_, Store>) -> Result<Vec<Entry>> {
    private(&store.root)?;
    let mut entries = vec![];
    for dir in fs::read_dir(&store.root).map_err(|_| "STORAGE")?.flatten() {
        if !dir.path().is_symlink() && Uuid::parse_str(&dir.file_name().to_string_lossy()).is_ok() {
            if let Ok(e) = read::<Entry>(dir.path().join("project.json")) {
                entries.push(e)
            }
        }
    }
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(entries)
}
#[tauri::command]
pub async fn save_project(store: State<'_, Store>, project: Project) -> Result<Entry> {
    store.save(project)
}
#[tauri::command]
pub async fn open_project(store: State<'_, Store>, id: String) -> Result<Project> {
    let dir = store.directory(&id)?;
    let meta: Entry = read(dir.join("project.json"))?;
    let p: Project = read(dir.join(format!("{}.json", meta.revision)))?;
    if p.version != 1 || p.entry.id != id || p.entry.revision != meta.revision {
        return Err("BAD_PROJECT".into());
    }
    Ok(p)
}
#[tauri::command]
pub fn delete_project(store: State<'_, Store>, id: String, revision: u32) -> Result<()> {
    let _guard = store.lock.lock().map_err(|_| "BUSY")?;
    let dir = store.directory(&id)?;
    let e: Entry = read(dir.join("project.json"))?;
    if e.revision != revision || id != e.id {
        return Err("REVISION_CONFLICT".into());
    }
    fs::remove_dir_all(dir).map_err(|_| "PURGE_FAILED".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn revisions() {
        let t = tempfile::tempdir().unwrap();
        let s = Store {
            root: t.path().join("projects"),
            lock: Arc::default(),
        };
        let p = Project {
            version: 1,
            entry: Entry {
                id: "".into(),
                revision: 0,
                name: "Test".into(),
                personal: false,
            },
            package: "test".into(),
            calibration: serde_json::Value::Null,
            consent: None,
        };
        let entry = s.save(p).unwrap();
        let dir = s.directory(&entry.id).unwrap();
        let prev = || read::<Project>(dir.join("1.json")).unwrap();
        assert_eq!(s.save(prev()).unwrap().revision, 2);
        assert_eq!(s.save(prev()).err().unwrap(), "REVISION_CONFLICT");
        assert!(s.directory("../").is_err())
    }
}

// Source retention is independent of immutable project revisions. Only an
// explicit save writes this single, expiring sidecar. Purge removes it in full.
#[derive(Serialize, Deserialize)]
pub struct Sources {
    pub expires: u64,
    pub views: Vec<serde_json::Value>,
}
fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn purge_expired(root: &Path, at: u64) {
    if root.is_symlink() {
        return;
    }
    if let Ok(entries) = fs::read_dir(root) {
        for dir in entries.flatten() {
            let base = dir.path();
            if base.is_symlink() || Uuid::parse_str(&dir.file_name().to_string_lossy()).is_err() {
                continue;
            }
            let path = base.join("sources.json");
            if !path.is_file() || path.is_symlink() {
                continue;
            }
            if read::<Sources>(path.clone()).is_ok_and(|s| s.expires <= at)
                && fs::remove_file(path).is_err()
            {
                eprintln!("PURGE_FAILED")
            }
        }
    }
}
pub fn schedule_expiry(root: PathBuf, lock: Arc<Mutex<()>>) {
    std::thread::spawn(move || {
        loop {
            if let Ok(_guard) = lock.lock() {
                purge_expired(&root, now());
            }
            std::thread::sleep(std::time::Duration::from_secs(300))
        }
    });
}
#[tauri::command]
pub async fn store_sources(
    store: State<'_, Store>,
    id: String,
    revision: u32,
    days: u32,
    views: Vec<serde_json::Value>,
) -> Result<u64> {
    let _guard = store.lock.lock().map_err(|_| "BUSY")?;
    let dir = store.directory(&id)?;
    let meta: Entry = read(dir.join("project.json"))?;
    if meta.revision != revision || meta.id != id {
        return Err("REVISION_CONFLICT".into());
    }
    let file = dir.join("sources.json");
    if days == 0 {
        if file.exists() {
            fs::remove_file(file).map_err(|_| "PURGE_FAILED")?
        }
        return Ok(0);
    }
    if !meta.personal || ![1, 7].contains(&days) || views.is_empty() || views.len() > 8 {
        return Err("PERMISSION".into());
    }
    for view in &views {
        if view["synthetic"] != false
            || view["src"]
                .as_str()
                .is_none_or(|v| !v.starts_with("data:image/png;base64,"))
        {
            return Err("FORMAT".into());
        }
    }
    let expires = now() + days as u64 * 86400;
    let bytes = serde_json::to_vec(&Sources { expires, views }).map_err(|_| "STORAGE")?;
    if bytes.len() > 50 * 1024 * 1024 {
        return Err("SIZE".into());
    }
    atomic(&file, &bytes)?;
    Ok(expires)
}
#[tauri::command]
pub async fn load_sources(store: State<'_, Store>, id: String) -> Result<Option<Sources>> {
    let _guard = store.lock.lock().map_err(|_| "BUSY")?;
    let file = store.directory(&id)?.join("sources.json");
    if !file.exists() {
        return Ok(None);
    }
    let data: Sources = read(file.clone())?;
    if data.expires <= now() {
        fs::remove_file(file).map_err(|_| "PURGE_FAILED")?;
        return Ok(None);
    }
    Ok(Some(data))
}
#[test]
fn expiration_only_removes_source_sidecar() {
    let t = tempfile::tempdir().unwrap();
    let dir = t.path().join(Uuid::new_v4().to_string());
    private(&dir).unwrap();
    let p = dir.join("sources.json");
    atomic(&p, br#"{"expires":12,"views":[]}"#).unwrap();
    atomic(&dir.join("project.json"), b"{}").unwrap();
    purge_expired(t.path(), 10);
    assert!(p.exists());
    purge_expired(t.path(), 12);
    assert!(!p.exists() && dir.join("project.json").exists())
}
