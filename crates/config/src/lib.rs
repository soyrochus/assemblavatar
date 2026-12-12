use serde_json::{Value, json};
use std::{
    collections::HashMap,
    env, fs,
    path::{Path, PathBuf},
};
type Vars = HashMap<String, String>;
#[derive(Default)]
pub struct Settings {
    pub key: String,
    pub model: String,
    pub delay: u32,
    pub models: PathBuf,
    pub level: String,
    pub sources: HashMap<String, &'static str>,
}
pub fn dotenv(data: &str) -> Result<Vars, String> {
    let mut out = Vars::new();
    for (i, s) in data.lines().map(str::trim).enumerate() {
        if s.is_empty() || s.starts_with('#') {
            continue;
        }
        let err = || format!("CONFIG_INVALID dotenv line {}", i + 1);
        let (name, v) = s.split_once('=').ok_or_else(err)?;
        let k = name.trim();
        let mut v = v.trim();
        if k.is_empty()
            || !k
                .bytes()
                .enumerate()
                .all(|(i, c)| c == b'_' || c.is_ascii_alphabetic() || i > 0 && c.is_ascii_digit())
            || out.contains_key(k)
        {
            return Err(err());
        }
        if v.starts_with(['"', '\'']) {
            if v.len() < 2 || v.as_bytes().last() != v.as_bytes().first() {
                return Err(err());
            }
            v = &v[1..v.len() - 1]
        }
        out.insert(k.to_owned(), v.to_owned());
    }
    Ok(out)
}
pub fn resolve(os: &Vars, env: &Vars, toml: &str) -> Result<Settings, String> {
    let file: toml::Table = toml.parse().map_err(|_| "CONFIG_INVALID file")?;
    let reg: Value =
        serde_json::from_str(include_str!("../../../packages/config/settings.json")).unwrap();
    let mut cfg = Settings::default();
    let mut values = Vars::new();
    for (k, r) in reg.as_object().unwrap() {
        if r["host"] == "server" {
            continue;
        }
        let err = || format!("CONFIG_INVALID {k}");
        let (source, raw) = if let Some(v) = os.get(k) {
            ("os", json!(v))
        } else if let Some(v) = env.get(k) {
            ("dotenv", json!(v))
        } else if let Some(v) = file.get(k) {
            ("file", json!(v))
        } else {
            ("default", r["default"].clone())
        };
        let val = if r["type"] == "int" && raw.is_i64() {
            raw.to_string()
        } else {
            raw.as_str().ok_or_else(err)?.to_string()
        };
        if val.contains(['\n', '\r', '\0']) {
            return Err(err());
        }
        match r["type"].as_str().unwrap() {
            "int" => {
                let n = val.parse::<u32>().map_err(|_| err())?;
                if !val.bytes().all(|c| c.is_ascii_digit())
                    || n < r["min"].as_u64().unwrap() as u32
                    || n > r["max"].as_u64().unwrap() as u32
                {
                    return Err(err());
                }
                cfg.delay = n;
            }
            "optionalId"
                if val.len() > 100
                    || !val
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c)) =>
            {
                return Err(err());
            }
            "enum" if !r["options"].as_array().unwrap().contains(&raw) => return Err(err()),
            "path" if !val.is_empty() && !Path::new(&val).is_absolute() => return Err(err()),
            _ => {}
        }
        cfg.sources.insert(k.to_string(), source);
        values.insert(k.to_string(), val);
    }
    cfg.model = values.remove("OPENAI_IMAGE_MODEL").unwrap();
    cfg.key = values.remove("OPENAI_API_KEY").unwrap();
    cfg.level = values.remove("ASSEMBLAVATAR_LOG_LEVEL").unwrap();
    cfg.models = PathBuf::from(&values["ASSEMBLAVATAR_MODEL_DIR"]);
    if cfg.models.as_os_str().is_empty() {
        cfg.models = dirs::data_dir()
            .unwrap_or_default()
            .join("assemblavatar/models")
    }
    Ok(cfg)
}
fn read(p: PathBuf) -> Result<String, String> {
    match fs::read_to_string(p) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(_) => Err("CONFIG_INVALID unreadable file".into()),
    }
}
pub fn load() -> Result<Settings, String> {
    let os = env::vars_os()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
        .collect();
    let p = env::current_dir().map_err(|_| "CONFIG_INVALID cwd")?;
    let dir = if cfg!(any(target_os = "windows", target_os = "macos")) {
        "Assemblavatar"
    } else {
        "assemblavatar"
    };
    let file = dirs::config_dir()
        .map(|d| read(d.join(dir).join("config.toml")))
        .transpose()?
        .unwrap_or_default();
    resolve(&os, &dotenv(&read(p.join(".env"))?)?, &file)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sources() {
        let cases: Vec<Value> =
            serde_json::from_str(include_str!("../../../tests/fixtures/config.json")).unwrap();
        for v in cases {
            let res = dotenv(v["env"].as_str().unwrap()).and_then(|env| {
                resolve(
                    &serde_json::from_value(v["os"].clone()).unwrap(),
                    &env,
                    v["file"].as_str().unwrap(),
                )
            });
            if v["invalid"] == true {
                assert!(res.is_err())
            } else {
                let got = res.unwrap();
                assert_eq!(got.delay, v["delay"]);
                assert_eq!(got.key, v["key"])
            }
        }
    }
    #[test]
    fn image_settings() {
        let env = Vars::from([("OPENAI_IMAGE_MODEL".into(), "configured-model".into())]);
        let disabled = Vars::from([("OPENAI_IMAGE_MODEL".into(), String::new())]);
        assert_eq!(
            resolve(&Vars::new(), &Vars::new(), "").unwrap().model,
            "gpt-image-2.5-sunburst"
        );
        assert_eq!(
            resolve(&Vars::new(), &env, "OPENAI_IMAGE_MODEL='file'")
                .unwrap()
                .model,
            "configured-model"
        );
        assert!(
            resolve(&disabled, &env, "OPENAI_IMAGE_MODEL='file'")
                .unwrap()
                .model
                .is_empty()
        );
    }
    #[test]
    fn invalid() {
        assert!(resolve(&Vars::new(), &Vars::new(), "OPENAI_API_KEY=123").is_err());
        assert!(resolve(&Vars::new(), &Vars::new(), "bad==").is_err())
    }
}
