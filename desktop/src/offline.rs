//! Músicas baixadas NO COMPUTADOR para ouvir offline (áudio + capa na pasta do app).
//! O download usa a mesma rota do stream: se a música ainda não está no servidor, o
//! servidor baixa antes (e ela fica salva lá também).

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet, VecDeque};
use std::time::{Duration, Instant};

use dioxus::prelude::*;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::sync::watch;
use tokio::task::AbortHandle;

use crate::api::{self, Track, TrackStatus};
use crate::uistate::{toast, Tone};
use crate::{protocol, rt, storage, ONLINE};

const INDEX: &str = "offline.json";
const PARALLEL: usize = 2;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OfflineItem {
    pub track: Track,
    /// nome do arquivo de áudio dentro da pasta offline
    pub file: String,
    pub cover: Option<String>,
    pub size: u64,
    #[serde(rename = "downloadedAt")]
    pub downloaded_at: f64,
}

pub static ITEMS: GlobalSignal<HashMap<String, OfflineItem>> = Signal::global(|| storage::read(INDEX).unwrap_or_default());
/// baixando agora: Some(0..1), ou None enquanto espera/sem tamanho
pub static PROGRESS: GlobalSignal<HashMap<String, Option<f64>>> = Signal::global(HashMap::new);

thread_local! {
    static QUEUE: RefCell<VecDeque<Track>> = const { RefCell::new(VecDeque::new()) };
    static TASKS: RefCell<HashMap<String, AbortHandle>> = RefCell::new(HashMap::new());
    static CANCELLED: RefCell<HashSet<String>> = RefCell::new(HashSet::new());
    static RUNNING: Cell<usize> = const { Cell::new(0) };
}

fn persist() {
    storage::write(INDEX, &*ITEMS.peek());
}

pub fn get(track_id: &str) -> Option<OfflineItem> {
    ITEMS.peek().get(track_id).cloned()
}

/// URL local (protocolo do app) do áudio baixado.
pub fn audio_url(item: &OfflineItem) -> String {
    format!("{}/offline/{}", protocol::BASE, item.file)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OfflineState {
    pub downloaded: bool,
    pub downloading: bool,
    pub progress: Option<f64>,
}

/// O componente que usa precisa ter `key` = id da faixa.
pub fn use_offline_state(track_id: &str) -> OfflineState {
    let a = track_id.to_string();
    let b = track_id.to_string();
    let downloaded = use_memo(move || ITEMS.read().contains_key(&a));
    let progress = use_memo(move || PROGRESS.read().get(&b).copied());
    let p = progress();
    OfflineState { downloaded: downloaded(), downloading: p.is_some(), progress: p.flatten() }
}

/// Capa salva no computador (offline), ou None.
pub fn use_offline_cover(track_id: &str) -> Option<String> {
    let id = track_id.to_string();
    let cover = use_memo(move || ITEMS.read().get(&id).and_then(|i| i.cover.clone()));
    cover().map(|c| format!("{}/offline/{c}", protocol::BASE))
}

/// Quantas destas estão no computador (só re-renderiza quando muda).
pub fn use_offline_count(ids: Vec<String>) -> Memo<usize> {
    use_memo(move || {
        let items = ITEMS.read();
        ids.iter().filter(|id| items.contains_key(*id)).count()
    })
}

pub fn use_any_downloading(ids: Vec<String>) -> Memo<bool> {
    use_memo(move || {
        let progress = PROGRESS.read();
        ids.iter().any(|id| progress.contains_key(id))
    })
}

/// Baixa no computador. Devolve quantas entraram na fila.
pub fn download(tracks: &[Track]) -> usize {
    let pending: Vec<Track> = {
        let items = ITEMS.peek();
        let progress = PROGRESS.peek();
        tracks
            .iter()
            .filter(|t| t.status != TrackStatus::Unavailable && !items.contains_key(&t.id) && !progress.contains_key(&t.id))
            .cloned()
            .collect()
    };
    if pending.is_empty() {
        return 0;
    }
    if !*ONLINE.peek() {
        toast("Sem internet para baixar agora.", Tone::Error);
        return 0;
    }
    {
        let mut progress = PROGRESS.write();
        for t in &pending {
            progress.insert(t.id.clone(), None);
        }
    }
    let count = pending.len();
    QUEUE.with(|q| q.borrow_mut().extend(pending));
    pump();
    count
}

fn pump() {
    while RUNNING.get() < PARALLEL {
        let Some(track) = QUEUE.with(|q| q.borrow_mut().pop_front()) else { break };
        RUNNING.set(RUNNING.get() + 1);
        spawn_forever(async move {
            download_one(track).await;
            RUNNING.set(RUNNING.get() - 1);
            pump();
        });
    }
}

fn set_progress(track_id: &str, value: Option<f64>) {
    if PROGRESS.peek().get(track_id).is_some_and(|v| *v != value) {
        PROGRESS.write().insert(track_id.to_string(), value);
    }
}

fn clear_progress(track_id: &str) {
    if PROGRESS.peek().contains_key(track_id) {
        PROGRESS.write().remove(track_id);
    }
}

fn safe_name(id: &str) -> String {
    id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect()
}

async fn download_one(track: Track) {
    if CANCELLED.with(|c| c.borrow_mut().remove(&track.id)) {
        clear_progress(&track.id);
        return;
    }
    let name = format!("{}.audio", safe_name(&track.id));
    let dir = storage::offline_dir();
    let (tx, mut rx) = watch::channel::<Option<f64>>(None);
    let url = format!("{}/api/tracks/{}/stream", api::SERVER, track.id);
    let token = api::token();
    let (file, partial) = (dir.join(&name), dir.join(format!("{name}.part")));
    let handle = rt::RT.spawn(fetch_to_file(url, token, file, partial.clone(), tx));
    TASKS.with(|t| t.borrow_mut().insert(track.id.clone(), handle.abort_handle()));

    let id = track.id.clone();
    spawn_forever(async move {
        while rx.changed().await.is_ok() {
            let value = *rx.borrow();
            set_progress(&id, value);
        }
    });

    match handle.await {
        Ok(Ok(size)) => {
            let cover = save_cover(&track).await;
            ITEMS.write().insert(
                track.id.clone(),
                OfflineItem { track: track.clone(), file: name, cover, size, downloaded_at: rt::now_ms() },
            );
            persist();
        }
        _ => {
            let _ = std::fs::remove_file(&partial);
            if !CANCELLED.with(|c| c.borrow_mut().remove(&track.id)) {
                toast(format!("Não baixou “{}” no computador.", track.title), Tone::Error);
            }
        }
    }
    TASKS.with(|t| t.borrow_mut().remove(&track.id));
    clear_progress(&track.id);
}

/// Baixa para `partial` (avisando o progresso) e, completo, renomeia para `file`.
pub async fn fetch_to_file(
    url: String,
    token: String,
    file: std::path::PathBuf,
    partial: std::path::PathBuf,
    tx: watch::Sender<Option<f64>>,
) -> Result<u64, String> {
    let response = api::client()
        .get(url)
        .bearer_auth(token)
        .timeout(Duration::from_secs(180))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    let total = response.content_length().unwrap_or(0);
    let mut out = tokio::fs::File::create(&partial).await.map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    let mut received = 0u64;
    let mut last = Instant::now();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        out.write_all(&chunk).await.map_err(|e| e.to_string())?;
        received += chunk.len() as u64;
        if last.elapsed() >= Duration::from_millis(300) {
            last = Instant::now();
            let _ = tx.send(if total > 0 { Some((received as f64 / total as f64).min(1.0)) } else { None });
        }
    }
    out.flush().await.map_err(|e| e.to_string())?;
    drop(out);
    let _ = tokio::fs::remove_file(&file).await;
    tokio::fs::rename(&partial, &file).await.map_err(|e| e.to_string())?;
    Ok(received)
}

/// A capa vai junto: offline a música continua com imagem.
async fn save_cover(track: &Track) -> Option<String> {
    let url = track.image_large.clone().or(track.image.clone()).or(track.image_small.clone())?;
    let name = format!("{}.cover", safe_name(&track.id));
    let path = storage::offline_dir().join(&name);
    rt::bg(async move {
        let response = api::client().get(url).timeout(Duration::from_secs(30)).send().await.ok()?;
        if response.status().as_u16() != 200 {
            return None;
        }
        let bytes = response.bytes().await.ok()?;
        tokio::fs::write(&path, &bytes).await.ok()?;
        Some(name)
    })
    .await
}

/// Remove do computador (cancela se ainda estiver baixando).
pub fn remove(track_ids: &[String]) {
    for id in track_ids {
        let was_queued = QUEUE.with(|q| {
            let mut q = q.borrow_mut();
            let before = q.len();
            q.retain(|t| &t.id != id);
            q.len() != before
        });
        if was_queued {
            clear_progress(id);
        }
        if let Some(task) = TASKS.with(|t| t.borrow().get(id).cloned()) {
            CANCELLED.with(|c| c.borrow_mut().insert(id.clone()));
            task.abort();
        }
    }
    let removed: Vec<OfflineItem> = {
        let items = ITEMS.peek();
        track_ids.iter().filter_map(|id| items.get(id).cloned()).collect()
    };
    if removed.is_empty() {
        return;
    }
    let dir = storage::offline_dir();
    for item in &removed {
        let _ = std::fs::remove_file(dir.join(&item.file));
        if let Some(cover) = &item.cover {
            let _ = std::fs::remove_file(dir.join(cover));
        }
    }
    {
        let mut items = ITEMS.write();
        for item in &removed {
            items.remove(&item.track.id);
        }
    }
    persist();
}
