//! O que o app guarda no computador (equivalente ao AsyncStorage do celular):
//! ajustes, a última versão de cada tela e o índice das músicas baixadas.

use std::path::PathBuf;
use std::sync::OnceLock;

use serde::de::DeserializeOwned;
use serde::Serialize;

static DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn dir() -> PathBuf {
    DIR.get_or_init(|| {
        let base = dirs::data_local_dir().unwrap_or_else(std::env::temp_dir).join("Escutify");
        let _ = std::fs::create_dir_all(base.join("cache"));
        let _ = std::fs::create_dir_all(base.join("offline"));
        base
    })
    .clone()
}

pub fn offline_dir() -> PathBuf {
    dir().join("offline")
}

fn path(name: &str) -> PathBuf {
    dir().join(name)
}

pub fn read<T: DeserializeOwned>(name: &str) -> Option<T> {
    let bytes = std::fs::read(path(name)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Serializa agora e grava em segundo plano (arquivo temporário + rename: nunca fica pela metade).
pub fn write<T: Serialize>(name: &str, value: &T) {
    let Ok(data) = serde_json::to_vec(value) else { return };
    write_bytes(path(name), data);
}

pub fn write_bytes(target: PathBuf, data: Vec<u8>) {
    crate::rt::fire(async move {
        let tmp = target.with_extension("tmp");
        if tokio::fs::write(&tmp, &data).await.is_ok() {
            let _ = tokio::fs::rename(&tmp, &target).await;
        }
    });
}

/// Nome de arquivo seguro para uma chave de cache ("playlist:abc" → "playlist_abc.json").
pub fn cache_file(key: &str) -> String {
    let safe: String = key.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    format!("cache/{safe}.json")
}

pub fn clear_cache() {
    if let Ok(entries) = std::fs::read_dir(dir().join("cache")) {
        for entry in entries.flatten() {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}
