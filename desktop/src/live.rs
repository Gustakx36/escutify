//! Tempo real, por partícula: cada faixa e cada playlist têm a própria entrada. Um
//! componente seleciona só a entrada dele (memo), então quando uma música termina de
//! baixar só aquela linha e o contador da playlist mudam.
//!
//! A sincronização é um único GET /api/live: a cada 1,5 s com download rolando,
//! a cada 5 s parado, pausado com a janela minimizada.

use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use dioxus::prelude::*;
use futures_util::future::{select, Either};
use tokio::sync::Notify;

use crate::api::{self, Playlist, PlaylistCounts, Track, TrackStatus};
use crate::rt;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Live {
    pub status: TrackStatus,
    pub progress: Option<f64>,
    pub liked: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PartialLive {
    pub status: Option<TrackStatus>,
    /// Some(None) = progresso desconhecido
    pub progress: Option<Option<f64>>,
    pub liked: Option<bool>,
}

impl PartialLive {
    fn merge(mut self, other: PartialLive) -> Self {
        if other.status.is_some() {
            self.status = other.status;
        }
        if other.progress.is_some() {
            self.progress = other.progress;
        }
        if other.liked.is_some() {
            self.liked = other.liked;
        }
        self
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PlaylistLive {
    pub cached: i64,
    pub queued: i64,
    /// você tocou em "parar": ao sair da fila não mostra ✓ de concluído
    pub stopped: bool,
}

pub static TRACKS: GlobalSignal<HashMap<String, PartialLive>> = Signal::global(HashMap::new);
pub static PLAYLISTS: GlobalSignal<HashMap<String, PlaylistLive>> = Signal::global(HashMap::new);

fn status_of(status: TrackStatus, progress: Option<f64>) -> PartialLive {
    PartialLive { status: Some(status), progress: Some(progress), liked: None }
}

/// Aplica só o que mudou (uma escrita só; o resto não re-renderiza).
fn apply_tracks(updates: Vec<(String, PartialLive)>, only_missing: bool) {
    let changes: Vec<(String, PartialLive)> = {
        let state = TRACKS.peek();
        updates
            .into_iter()
            .filter_map(|(id, value)| {
                let current = state.get(&id).copied();
                if only_missing && current.is_some() {
                    return None;
                }
                let merged = current.unwrap_or_default().merge(value);
                (current != Some(merged)).then_some((id, merged))
            })
            .collect()
    };
    if !changes.is_empty() {
        let mut state = TRACKS.write();
        for (id, value) in changes {
            state.insert(id, value);
        }
    }
}

/// Dados vindos de uma tela (playlist, busca…). Por padrão só preenche o que o app
/// ainda não sabe — o tempo real é mais novo que um cache de tela.
pub fn seed_tracks(list: &[Track], override_all: bool) {
    if override_all {
        apply_tracks(
            list.iter()
                .map(|t| (t.id.clone(), PartialLive { status: Some(t.status), progress: Some(t.progress), liked: Some(t.liked) }))
                .collect(),
            false,
        );
        return;
    }
    apply_tracks(
        list.iter()
            .filter(|t| t.status != TrackStatus::Cached)
            .map(|t| (t.id.clone(), PartialLive { status: Some(t.status), progress: Some(t.progress), liked: Some(t.liked) }))
            .collect(),
        true,
    );
    // "salva no servidor" vinda do servidor sempre vale: corrige um status velho do app
    apply_tracks(
        list.iter().filter(|t| t.status == TrackStatus::Cached).map(|t| (t.id.clone(), status_of(TrackStatus::Cached, Some(1.0)))).collect(),
        false,
    );
}

pub fn merge(track: &Track, entry: Option<PartialLive>) -> Live {
    let entry = entry.unwrap_or_default();
    Live {
        status: entry.status.unwrap_or(track.status),
        progress: entry.progress.unwrap_or(track.progress),
        liked: entry.liked.unwrap_or(track.liked),
    }
}

/// Estado ao vivo de uma faixa. O componente que usa precisa ter `key` = id da faixa.
pub fn use_live(track: &Track) -> Live {
    let id = track.id.clone();
    let entry = use_memo(move || TRACKS.read().get(&id).copied());
    merge(track, entry())
}

pub fn get_live(track_id: &str) -> Option<PartialLive> {
    TRACKS.peek().get(track_id).copied()
}

/// Ids das faixas cujo status (ao vivo) passa no filtro, como texto: só muda quando o conjunto muda.
pub fn use_filtered_ids(list: Vec<(String, TrackStatus)>, keep: fn(TrackStatus) -> bool) -> Memo<String> {
    use_memo(move || {
        let state = TRACKS.read();
        list.iter()
            .filter(|(id, status)| keep(state.get(id).and_then(|e| e.status).unwrap_or(*status)))
            .map(|(id, _)| id.as_str())
            .collect::<Vec<_>>()
            .join(",")
    })
}

pub async fn set_liked(track: &Track, liked: bool) -> Result<(), api::ApiError> {
    let previous = get_live(&track.id).and_then(|e| e.liked).unwrap_or(track.liked);
    apply_tracks(vec![(track.id.clone(), PartialLive { liked: Some(liked), ..Default::default() })], false);
    if let Err(err) = api::like(track.id.clone(), liked).await {
        apply_tracks(vec![(track.id.clone(), PartialLive { liked: Some(previous), ..Default::default() })], false);
        return Err(err);
    }
    Ok(())
}

pub fn seed_playlists(list: &[Playlist]) {
    let missing: Vec<&Playlist> = {
        let state = PLAYLISTS.peek();
        list.iter().filter(|p| !state.contains_key(&p.id)).collect()
    };
    if !missing.is_empty() {
        let mut state = PLAYLISTS.write();
        for p in missing {
            state.insert(p.id.clone(), PlaylistLive { cached: p.cached_count, queued: 0, stopped: false });
        }
    }
}

/// Estado ao vivo de uma playlist. O componente que usa precisa ter `key` = id da playlist.
pub fn use_playlist_live(id: &str, cached_count: i64) -> PlaylistLive {
    let id = id.to_string();
    let entry = use_memo(move || PLAYLISTS.read().get(&id).copied());
    entry().unwrap_or(PlaylistLive { cached: cached_count, queued: 0, stopped: false })
}

/// Você parou o "salvar tudo": a fila some sem o ✓ de concluído.
pub fn mark_stopped(playlist_id: &str) {
    let mut state = PLAYLISTS.write();
    let entry = state.entry(playlist_id.to_string()).or_default();
    entry.queued = 0;
    entry.stopped = true;
}

fn apply_playlists(update: HashMap<String, PlaylistCounts>) {
    let changes: Vec<(String, PlaylistLive)> = {
        let state = PLAYLISTS.peek();
        update
            .into_iter()
            .filter_map(|(id, value)| {
                let current = state.get(&id);
                // voltou para a fila depois de um "parar": volta a mostrar o progresso normal
                let stopped = current.is_some_and(|c| c.stopped) && value.queued == 0;
                let next = PlaylistLive { cached: value.cached, queued: value.queued, stopped };
                (current != Some(&next)).then_some((id, next))
            })
            .collect()
    };
    if !changes.is_empty() {
        let mut state = PLAYLISTS.write();
        for (id, value) in changes {
            state.insert(id, value);
        }
    }
}

// ── sincronização ─────────────────────────────────────────────────────────────

static NUDGE: LazyLock<Notify> = LazyLock::new(Notify::new);
/// janela visível (o celular pausa com o app em segundo plano)
pub static ACTIVE: GlobalSignal<bool> = Signal::global(|| true);

thread_local! {
    static GENERATION: Cell<u64> = const { Cell::new(0) };
    static RUNNING: Cell<bool> = const { Cell::new(false) };
}

pub fn start_live_sync() {
    if RUNNING.get() {
        return;
    }
    RUNNING.set(true);
    let generation = GENERATION.get() + 1;
    GENERATION.set(generation);
    spawn_forever(async move {
        let mut since = 0.0;
        let mut last_active: HashSet<String> = HashSet::new();
        loop {
            if GENERATION.get() != generation {
                return;
            }
            let mut busy = false;
            if *ACTIVE.peek() {
                if let Ok(data) = api::live(since).await {
                    if GENERATION.get() != generation {
                        return;
                    }
                    since = data.now;
                    let mut updates = Vec::new();
                    let mut active = HashSet::new();
                    let mut finished = HashSet::new();
                    for job in &data.active {
                        for id in &job.track_ids {
                            active.insert(id.clone());
                            updates.push((id.clone(), status_of(TrackStatus::Downloading, job.progress)));
                        }
                    }
                    for job in &data.done {
                        for id in &job.track_ids {
                            if !active.contains(id) {
                                finished.insert(id.clone());
                                updates.push((
                                    id.clone(),
                                    if job.cached { status_of(TrackStatus::Cached, Some(1.0)) } else { status_of(TrackStatus::Ready, None) },
                                ));
                            }
                        }
                    }
                    // estava baixando e sumiu sem aviso (ex.: servidor reiniciou): pergunta o status
                    let vanished: Vec<String> = last_active.iter().filter(|id| !active.contains(*id) && !finished.contains(*id)).cloned().collect();
                    busy = !data.active.is_empty() || data.playlists.values().any(|p| p.queued > 0);
                    last_active = active;
                    apply_tracks(updates, false);
                    apply_playlists(data.playlists);
                    if !vanished.is_empty() {
                        if let Ok(statuses) = api::status(vanished).await {
                            apply_tracks(statuses.into_iter().map(|(id, s)| (id, status_of(s.status, s.progress))).collect(), false);
                        }
                    }
                }
            }
            if GENERATION.get() != generation {
                return;
            }
            let wait = Box::pin(rt::sleep(if busy { 1500 } else { 5000 }));
            let nudged = Box::pin(NUDGE.notified());
            if let Either::Right(_) = select(wait, nudged).await {
                // algo acabou de começar (play, "salvar tudo"): consulta já, sem esperar o ciclo
                rt::sleep(300).await;
            }
        }
    });
}

pub fn stop_live_sync() {
    RUNNING.set(false);
    GENERATION.set(GENERATION.get() + 1);
}

/// Algo acabou de começar (play, "salvar tudo"): consulta já, sem esperar o ciclo.
pub fn nudge_live() {
    if RUNNING.get() {
        NUDGE.notify_one();
    }
}
