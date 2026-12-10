//! O que estava tocando sobrevive a fechar o app: fila, música, segundo, de onde
//! tocava, aleatório/repetir. Fica no computador (abre na hora, funciona sem internet)
//! e no servidor (vale entre desktop, celular e web: ao abrir, ganha o mais novo).

use std::cell::Cell;

use dioxus::prelude::*;
use serde::{Deserialize, Serialize};

use crate::api::{self, PlayerSource, PlayerState, PlayerStateBody, Track};
use crate::player::{self, PlaySource, Repeat, SourceKind, PLAYBACK, PROGRESS, QUEUE, UI};
use crate::{rt, storage};

const FILE: &str = "player.json";
/// fila guardada no máximo com isso de músicas
const MAX: usize = 400;
const LOCAL_EVERY_MS: f64 = 5_000.0;
const SERVER_EVERY_MS: f64 = 15_000.0;

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Stored {
    tracks: Vec<Track>,
    index: usize,
    position: f64,
    playing: bool,
    source: Option<PlayerSource>,
    shuffle: bool,
    repeat: String,
    #[serde(default)]
    auto: Vec<String>,
    /// ms, relógio do computador
    saved_at: f64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// mudou música/fila/pausou: servidor em ~1 s
    Now,
    /// tocando: computador a cada 5 s, servidor a cada 15 s
    Soft,
    /// janela escondida/minimizada: manda já
    Leave,
}

thread_local! {
    /// só depois de restaurar na abertura: antes disso, salvar apagaria o estado guardado
    static READY: Cell<bool> = const { Cell::new(false) };
    static RESTORE_STARTED: Cell<bool> = const { Cell::new(false) };
    static BRIDGE_READY: Cell<bool> = const { Cell::new(false) };
    static LOCAL_AT: Cell<f64> = const { Cell::new(0.0) };
    static SERVER_AT: Cell<f64> = const { Cell::new(0.0) };
    static SERVER_GEN: Cell<u64> = const { Cell::new(0) };
}

fn kind_name(kind: SourceKind) -> &'static str {
    match kind {
        SourceKind::Playlist => "playlist",
        SourceKind::Liked => "liked",
        SourceKind::Search => "search",
        SourceKind::Recent => "recent",
        SourceKind::Library => "library",
        SourceKind::Single => "single",
        SourceKind::Radio => "radio",
    }
}

fn kind_from(name: &str) -> SourceKind {
    match name {
        "playlist" => SourceKind::Playlist,
        "liked" => SourceKind::Liked,
        "search" => SourceKind::Search,
        "recent" | "last" => SourceKind::Recent,
        "library" => SourceKind::Library,
        "radio" => SourceKind::Radio,
        // artista, rádio… (web/celular): o desktop toca como lista avulsa
        _ => SourceKind::Single,
    }
}

fn repeat_name(repeat: Repeat) -> &'static str {
    match repeat {
        Repeat::Off => "off",
        Repeat::Queue => "all",
        Repeat::Track => "one",
    }
}

fn repeat_from(name: &str) -> Repeat {
    match name {
        "all" => Repeat::Queue,
        "one" => Repeat::Track,
        _ => Repeat::Off,
    }
}

fn to_stored_source(source: &PlaySource) -> PlayerSource {
    PlayerSource { kind: kind_name(source.kind).into(), id: source.id.clone(), name: source.name.clone() }
}

fn to_source(stored: &PlayerSource) -> PlaySource {
    PlaySource::new(kind_from(&stored.kind), stored.id.as_deref(), stored.name.clone())
}

/// A ponte com o `<audio>` ficou pronta (a restauração espera por ela).
pub fn on_bridge_ready() {
    BRIDGE_READY.set(true);
}

fn snapshot() -> Option<Stored> {
    if player::is_previewing() || player::is_restoring() {
        return None;
    }
    let queue = QUEUE.peek();
    let index = queue.index?;
    if queue.items.is_empty() {
        return None;
    }
    let (start, end) = if queue.items.len() > MAX {
        let start = index.saturating_sub(50).min(queue.items.len() - MAX);
        (start, start + MAX)
    } else {
        (0, queue.items.len())
    };
    let ui = UI.peek();
    Some(Stored {
        tracks: queue.items[start..end].iter().map(|i| i.track.clone()).collect(),
        index: index - start,
        position: PROGRESS.peek().position,
        playing: PLAYBACK.peek().playing(),
        source: ui.source.as_ref().or(queue.current().map(|c| &c.source)).map(to_stored_source),
        shuffle: ui.shuffle,
        repeat: repeat_name(ui.repeat).into(),
        auto: queue.items[start..end].iter().filter(|i| i.autoplay).map(|i| i.track.id.clone()).collect(),
        saved_at: rt::now_ms(),
    })
}

fn push_server(stored: Stored) {
    SERVER_AT.set(rt::now_ms());
    SERVER_GEN.set(SERVER_GEN.get() + 1);
    let body = PlayerStateBody {
        track_ids: stored.tracks.iter().map(|t| t.id.clone()).collect(),
        index: stored.index,
        position: (stored.position * 10.0).round() / 10.0,
        playing: stored.playing,
        source: stored.source,
        shuffle: stored.shuffle,
        repeat: stored.repeat,
        auto_ids: stored.auto,
        device: "desktop".into(),
    };
    api::put_player_state(body);
}

/// Guarda o estado (no computador e no servidor, conforme `mode`).
pub fn save(mode: Mode) {
    if !READY.get() {
        return;
    }
    let now = rt::now_ms();
    if mode == Mode::Soft && now - LOCAL_AT.get() < LOCAL_EVERY_MS {
        return;
    }
    let Some(stored) = snapshot() else { return };
    LOCAL_AT.set(now);
    storage::write(FILE, &stored);
    match mode {
        Mode::Leave => push_server(stored),
        Mode::Soft => {
            if now - SERVER_AT.get() > SERVER_EVERY_MS {
                push_server(stored);
            }
        }
        Mode::Now => {
            // várias mudanças seguidas (pular músicas): manda só a última
            let gen = SERVER_GEN.get() + 1;
            SERVER_GEN.set(gen);
            spawn_forever(async move {
                rt::sleep(1000).await;
                if SERVER_GEN.get() == gen {
                    if let Some(latest) = snapshot() {
                        push_server(latest);
                    }
                }
            });
        }
    }
}

/// Desconectou: o que estava tocando é da pessoa que saiu (no servidor continua dela).
pub fn forget() {
    READY.set(false);
    RESTORE_STARTED.set(false);
    let _ = std::fs::remove_file(storage::dir().join(FILE));
}

fn from_remote(remote: PlayerState) -> Stored {
    Stored {
        tracks: remote.tracks,
        index: remote.index,
        position: remote.position,
        playing: remote.playing,
        source: remote.source,
        shuffle: remote.shuffle,
        repeat: remote.repeat,
        auto: remote.auto_ids,
        saved_at: remote.updated_at * 1000.0,
    }
}

/// Abertura (já conectado): volta a fila guardada — a mais nova entre computador e
/// servidor — na música e no segundo em que parou, pausada e pronta para o play.
pub fn restore() {
    if RESTORE_STARTED.get() {
        return;
    }
    RESTORE_STARTED.set(true);
    spawn_forever(async {
        let local: Option<Stored> = storage::read::<Stored>(FILE).filter(|s| !s.tracks.is_empty());
        let remote = api::player_state().await.ok().flatten().filter(|r| !r.tracks.is_empty());
        let mut pick = local;
        if let Some(remote) = remote {
            let local_at = pick.as_ref().map(|s| s.saved_at).unwrap_or(0.0);
            if remote.updated_at * 1000.0 > local_at + 1000.0 {
                pick = Some(from_remote(remote));
            }
        }
        // o `<audio>` da página precisa estar pronto para receber a música
        for _ in 0..50 {
            if BRIDGE_READY.get() {
                break;
            }
            rt::sleep(100).await;
        }
        // a pessoa já deu play em outra coisa enquanto carregava: vale o que ela escolheu
        if let Some(stored) = pick.filter(|_| QUEUE.peek().items.is_empty()) {
            if stored.index < stored.tracks.len() {
                let source = stored.source.as_ref().map(to_source);
                player::restore_queue(
                    &stored.tracks,
                    stored.index,
                    stored.position,
                    source,
                    stored.shuffle,
                    repeat_from(&stored.repeat),
                    &stored.auto,
                );
            }
        }
        READY.set(true);
    });
}
