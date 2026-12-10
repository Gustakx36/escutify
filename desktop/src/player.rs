//! Player: fila, aleatório, repetir, prévia de versão e os avisos ao servidor
//! ("tocou", pré-carregar a próxima). O áudio em si é o `<audio>` do WebView2
//! (Opus/WebM com Range: dá para pular mesmo enquanto o servidor ainda baixa).

use std::cell::{Cell, RefCell};

use dioxus::prelude::*;
use serde_json::{json, Value};

use crate::api::{self, Track, TrackStatus};
use crate::live::{get_live, nudge_live};
use crate::uistate::{next_id, toast, Tone};
use crate::{offline, resources, rt, ONLINE};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SourceKind {
    Playlist,
    Liked,
    Search,
    Recent,
    Library,
    Single,
    /// "rádio" da música (tela de rádio ou reprodução automática)
    Radio,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PlaySource {
    pub kind: SourceKind,
    pub id: Option<String>,
    pub name: String,
}

impl PlaySource {
    pub fn new(kind: SourceKind, id: Option<&str>, name: impl Into<String>) -> Self {
        Self { kind, id: id.map(str::to_string), name: name.into() }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct QueueItem {
    pub uid: u64,
    pub track: Track,
    pub source: PlaySource,
    pub url: String,
    /// arquivo do computador: não precisa de pré-carregamento no servidor
    pub local: bool,
    /// emendada pela reprodução automática (o que a pessoa põe na fila entra antes)
    pub autoplay: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Repeat {
    Off,
    Queue,
    Track,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Queue {
    pub items: Vec<QueueItem>,
    pub index: Option<usize>,
}

impl Queue {
    pub fn current(&self) -> Option<&QueueItem> {
        self.items.get(self.index?)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PlayerUi {
    pub source: Option<PlaySource>,
    pub shuffle: bool,
    pub repeat: Repeat,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    None,
    Loading,
    Buffering,
    Playing,
    Paused,
    Ended,
    Error,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Playback {
    pub state: State,
    pub play_when_ready: bool,
}

impl Playback {
    /// tocando (ou carregando para tocar)
    pub fn playing(&self) -> bool {
        self.play_when_ready && !matches!(self.state, State::Error | State::Ended | State::None)
    }
    pub fn buffering(&self) -> bool {
        self.play_when_ready && matches!(self.state, State::Loading | State::Buffering)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Progress {
    pub position: f64,
    pub duration: f64,
    pub buffered: f64,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PreviewState {
    pub video_id: Option<String>,
    pub loading: bool,
}

pub static QUEUE: GlobalSignal<Queue> = Signal::global(Queue::default);
pub static UI: GlobalSignal<PlayerUi> = Signal::global(|| PlayerUi { source: None, shuffle: false, repeat: Repeat::Off });
pub static PLAYBACK: GlobalSignal<Playback> = Signal::global(|| Playback { state: State::None, play_when_ready: false });
pub static PROGRESS: GlobalSignal<Progress> = Signal::global(Progress::default);
pub static PREVIEW: GlobalSignal<PreviewState> = Signal::global(PreviewState::default);

struct Saved {
    queue: Queue,
    position: f64,
    playing: bool,
    repeat: Repeat,
}

thread_local! {
    /// ordem original da fila, para desfazer o aleatório
    static ORIGINAL: RefCell<Vec<QueueItem>> = const { RefCell::new(Vec::new()) };
    static LOAD_GEN: Cell<u64> = const { Cell::new(0) };
    static ERRORS: Cell<u32> = const { Cell::new(0) };
    static SAVED: RefCell<Option<Saved>> = const { RefCell::new(None) };
    static PREVIEW_GEN: Cell<u64> = const { Cell::new(0) };
    /// voltando a fila depois da prévia: não conta como "tocou de novo"
    static RESTORING: Cell<bool> = const { Cell::new(false) };
    /// faixa cujo rádio está sendo buscado agora (reprodução automática)
    static RADIO_FOR: RefCell<Option<String>> = const { RefCell::new(None) };
}

pub const PREVIEW_SECONDS: u64 = 30;
const START_AT: f64 = 0.35;

fn js(code: String) {
    let _ = document::eval(&code);
}

pub fn apply_volume(v: f64) {
    let v = if v.is_finite() { v.clamp(0.0, 1.0) } else { 1.0 };
    js(format!("window.__esc && window.__esc.setVolume({v})"));
}

// ── leitura ──

pub fn active() -> Option<QueueItem> {
    QUEUE.peek().current().cloned()
}

/// Id da faixa tocando (listas só re-renderizam quando muda).
pub fn use_active_id() -> Memo<Option<String>> {
    use_memo(|| QUEUE.read().current().map(|i| i.track.id.clone()))
}

pub fn use_is_playing() -> Memo<bool> {
    use_memo(|| PLAYBACK.read().playing())
}

pub fn use_has_active() -> Memo<bool> {
    use_memo(|| QUEUE.read().current().is_some())
}

pub fn is_previewing() -> bool {
    PREVIEW.peek().video_id.is_some()
}

pub fn is_restoring() -> bool {
    RESTORING.get()
}

// ── fila ──

pub fn to_item(track: &Track, source: &PlaySource) -> QueueItem {
    // baixada no computador: toca o arquivo local (funciona sem internet e não gasta dados)
    let local = offline::get(&track.id);
    QueueItem {
        uid: next_id(),
        track: track.clone(),
        source: source.clone(),
        url: local.as_ref().map(offline::audio_url).unwrap_or_else(|| api::stream_url(&track.id)),
        local: local.is_some(),
        autoplay: false,
    }
}

fn shuffled<T>(mut items: Vec<T>) -> Vec<T> {
    fastrand::shuffle(&mut items);
    items
}

fn meta_json(item: &QueueItem) -> Value {
    let t = &item.track;
    let art = offline::get(&t.id)
        .and_then(|o| o.cover.map(|c| format!("{}/offline/{c}", crate::protocol::BASE)))
        .or(t.image_large.clone())
        .or(t.image.clone());
    json!({"title": t.title, "artist": t.artist, "album": t.album, "art": art})
}

fn next_gen() -> u64 {
    let g = LOAD_GEN.get() + 1;
    LOAD_GEN.set(g);
    g
}

/// Carrega a faixa atual no `<audio>`.
fn load_current(start_at: f64, play: bool) {
    let Some(item) = active() else { return };
    let gen = next_gen();
    js(format!(
        "window.__esc && window.__esc.load({gen}, {}, {start_at}, {play}, {})",
        Value::String(item.url.clone()),
        meta_json(&item)
    ));
    *PLAYBACK.write() = Playback { state: State::Loading, play_when_ready: play };
    *PROGRESS.write() = Progress { position: start_at, duration: item.track.duration_ms.unwrap_or(0.0) / 1000.0, buffered: 0.0 };
}

fn set_active(index: usize, play: bool) {
    QUEUE.write().index = Some(index);
    load_current(0.0, play);
    on_active_changed();
}

/// A faixa mudou: registra "tocou" e já pede para o servidor baixar a próxima.
fn on_active_changed() {
    let Some(item) = active() else { return };
    if RESTORING.get() {
        return;
    }
    crate::session::save(crate::session::Mode::Now);
    if get_live(&item.track.id).and_then(|l| l.status).unwrap_or(item.track.status) != TrackStatus::Cached {
        nudge_live();
    }
    // o servidor registra o play; "Últimas tocadas" na tela atualiza logo depois
    // e a playlist de onde veio sobe para o topo da lista
    spawn_forever(async {
        rt::sleep(1500).await;
        resources::invalidate(&["last-played", "home", "playlists"]);
    });
    api::post_played(item.track.id.clone(), (item.source.kind == SourceKind::Playlist).then(|| item.source.id.clone()).flatten());
    let next = QUEUE.peek().index.and_then(|i| QUEUE.peek().items.get(i + 1).cloned());
    if let Some(next) = next.filter(|n| !n.local) {
        api::post_prefetch(next.track.id);
    }
    // última da fila: já emenda as parecidas (reprodução automática)
    continue_with_radio(false);
}

/// Reprodução automática (como no Spotify): tocando a última da fila, sem repetir,
/// emenda o "rádio" dela (parecidas do YouTube Music) no fim — antes de acabar, para a
/// troca ser sem espera. `play`: a fila já acabou, então começa a primeira emendada.
fn continue_with_radio(play: bool) {
    let Some(item) = active() else { return };
    let last = {
        let q = QUEUE.peek();
        q.index.is_some_and(|i| i + 1 == q.items.len())
    };
    if !last || UI.peek().repeat != Repeat::Off || !crate::settings::autoplay() || !*ONLINE.peek() || is_previewing() {
        return;
    }
    let seed = item.track.id.clone();
    if RADIO_FOR.with(|r| r.borrow().as_deref() == Some(seed.as_str())) {
        return;
    }
    RADIO_FOR.with(|r| *r.borrow_mut() = Some(seed.clone()));
    spawn_forever(async move {
        let result = api::radio(seed.clone()).await;
        RADIO_FOR.with(|r| *r.borrow_mut() = None);
        // sem rádio (sem versão no YouTube, servidor fora…): a fila só acaba, como antes
        let Ok(radio) = result else { return };
        // a fila mudou enquanto buscava (tocou outra coisa, ou já tem próxima): deixa quieto
        let (still_last, have) = {
            let q = QUEUE.peek();
            let still = q.index.is_some_and(|i| i + 1 == q.items.len() && q.items[i].track.id == seed);
            let have: std::collections::HashSet<String> = q.items.iter().map(|i| i.track.id.clone()).collect();
            (still, have)
        };
        if !still_last {
            return;
        }
        let source = PlaySource::new(SourceKind::Radio, Some(&seed), radio.name.clone());
        let extra: Vec<QueueItem> = radio
            .tracks
            .iter()
            .filter(|t| t.status != TrackStatus::Unavailable && !have.contains(&t.id))
            .take(25)
            .map(|t| QueueItem { autoplay: true, ..to_item(t, &source) })
            .collect();
        if extra.is_empty() {
            return;
        }
        ORIGINAL.with(|o| o.borrow_mut().extend(extra.iter().cloned()));
        QUEUE.write().items.extend(extra);
        crate::session::save(crate::session::Mode::Now);
        if play {
            if let Some(index) = QUEUE.peek().index {
                set_active(index + 1, true);
            }
        }
    });
}

/// Toca uma lista a partir de `start_index` (ou aleatória, se `shuffle`).
pub fn play_tracks(tracks: &[Track], start_index: usize, source: PlaySource, shuffle: Option<bool>) {
    let start_id = tracks.get(start_index).map(|t| t.id.clone());
    let mut playable: Vec<&Track> =
        tracks.iter().filter(|t| t.status != TrackStatus::Unavailable || Some(&t.id) == start_id.as_ref()).collect();
    // sem internet: só o que está baixado no computador
    if !*ONLINE.peek() {
        playable.retain(|t| offline::get(&t.id).is_some());
        if playable.is_empty() {
            toast("Sem internet: só tocam as músicas baixadas no computador.", Tone::Error);
            return;
        }
    }
    if playable.is_empty() {
        return;
    }
    let first_id = start_id.unwrap_or_else(|| playable[0].id.clone());
    let items: Vec<QueueItem> = playable.iter().map(|t| to_item(t, &source)).collect();
    ORIGINAL.with(|o| *o.borrow_mut() = items.clone());
    let use_shuffle = shuffle.unwrap_or(UI.peek().shuffle);
    let first_pos = items.iter().position(|i| i.track.id == first_id).unwrap_or(0);
    let queue = if use_shuffle {
        let mut rest = items.clone();
        let first = rest.remove(first_pos);
        let mut q = vec![first];
        q.extend(shuffled(rest));
        q
    } else {
        items
    };
    let index = if use_shuffle { 0 } else { first_pos };
    {
        let mut ui = UI.write();
        ui.source = Some(source);
        ui.shuffle = use_shuffle;
    }
    ERRORS.set(0);
    QUEUE.write().items = queue;
    set_active(index, true);
}

pub fn play_shuffled(tracks: &[Track], source: PlaySource) {
    let playable: Vec<Track> = tracks.iter().filter(|t| t.status != TrackStatus::Unavailable).cloned().collect();
    if !playable.is_empty() {
        let start = fastrand::usize(..playable.len());
        play_tracks(&playable, start, source, Some(true));
    }
}

pub fn toggle_shuffle() {
    let next = !UI.peek().shuffle;
    UI.write().shuffle = next;
    let Some(index) = QUEUE.peek().index else { return };
    if QUEUE.peek().items.len() < 2 {
        return;
    }
    let original = ORIGINAL.with(|o| o.borrow().clone());
    let mut queue = QUEUE.write();
    let current_id = queue.items[index].track.id.clone();
    queue.items.truncate(index + 1);
    if next {
        let played: std::collections::HashSet<String> = queue.items.iter().map(|t| t.track.id.clone()).collect();
        let rest: Vec<QueueItem> = original.into_iter().filter(|t| !played.contains(&t.track.id)).collect();
        queue.items.extend(shuffled(rest));
    } else {
        let position = original.iter().position(|t| t.track.id == current_id).map(|p| p + 1).unwrap_or(0);
        queue.items.extend(original.into_iter().skip(position));
    }
    drop(queue);
    crate::session::save(crate::session::Mode::Now);
}

pub fn cycle_repeat() {
    let mut ui = UI.write();
    ui.repeat = match ui.repeat {
        Repeat::Off => Repeat::Queue,
        Repeat::Queue => Repeat::Track,
        Repeat::Track => Repeat::Off,
    };
    drop(ui);
    crate::session::save(crate::session::Mode::Now);
}

pub fn play_next(track: &Track, source: &PlaySource) {
    let Some(index) = QUEUE.peek().index else {
        play_tracks(std::slice::from_ref(track), 0, PlaySource::new(SourceKind::Single, None, track.title.clone()), None);
        return;
    };
    QUEUE.write().items.insert(index + 1, to_item(track, source));
    crate::session::save(crate::session::Mode::Now);
}

pub fn add_to_queue(track: &Track, source: &PlaySource) {
    if QUEUE.peek().index.is_none() {
        play_tracks(std::slice::from_ref(track), 0, PlaySource::new(SourceKind::Single, None, track.title.clone()), None);
        return;
    }
    // como no Spotify: o que você põe na fila toca antes das emendadas automaticamente
    let item = to_item(track, source);
    {
        let mut queue = QUEUE.write();
        let current = queue.index.unwrap_or(0);
        match queue.items.iter().enumerate().position(|(i, q)| i > current && q.autoplay) {
            Some(at) => queue.items.insert(at, item),
            None => queue.items.push(item),
        }
    }
    crate::session::save(crate::session::Mode::Now);
}

/// Versão trocada da faixa tocando: recarrega para já ouvir a nova.
pub fn replace_current(track: &Track) {
    let Some(item) = active() else { return };
    if let Some(index) = QUEUE.peek().index {
        QUEUE.write().items[index] = to_item(track, &item.source);
    }
    load_current(0.0, true);
}

pub fn remove(index: usize) {
    let mut queue = QUEUE.write();
    if index < queue.items.len() && Some(index) != queue.index {
        queue.items.remove(index);
        if let Some(current) = queue.index {
            if index < current {
                queue.index = Some(current - 1);
            }
        }
    }
    drop(queue);
    crate::session::save(crate::session::Mode::Now);
}

/// Fila: tocar nesta (a partir da fila).
pub fn skip_to(index: usize) {
    if index < QUEUE.peek().items.len() {
        set_active(index, true);
    }
}

// ── controles ──

pub fn play() {
    if active().is_none() {
        return;
    }
    if PLAYBACK.peek().state == State::Ended {
        seek(0.0);
    }
    PLAYBACK.write().play_when_ready = true;
    js("window.__esc && window.__esc.play()".into());
}

pub fn pause() {
    PLAYBACK.write().play_when_ready = false;
    js("window.__esc && window.__esc.pause()".into());
}

pub fn toggle() {
    if PLAYBACK.peek().playing() {
        pause();
    } else {
        play();
    }
}

pub fn seek(seconds: f64) {
    PROGRESS.write().position = seconds;
    js(format!("window.__esc && window.__esc.seek({seconds})"));
}

pub fn skip_next() {
    let (index, len) = {
        let q = QUEUE.peek();
        (q.index, q.items.len())
    };
    let Some(index) = index else { return };
    let play = PLAYBACK.peek().play_when_ready;
    if index + 1 < len {
        set_active(index + 1, play);
    } else if UI.peek().repeat == Repeat::Queue && len > 0 {
        set_active(0, play);
    }
}

/// Volta para o início se já tocou alguns segundos; senão, faixa anterior.
pub fn smart_previous() {
    let Some(index) = QUEUE.peek().index else { return };
    let play = PLAYBACK.peek().play_when_ready;
    if PROGRESS.peek().position > 3.0 {
        seek(0.0);
    } else if index > 0 {
        set_active(index - 1, play);
    } else if UI.peek().repeat == Repeat::Queue && QUEUE.peek().items.len() > 1 {
        let last = QUEUE.peek().items.len() - 1;
        set_active(last, play);
    } else {
        seek(0.0);
    }
}

/// Fila guardada voltando ao abrir o app (session): pronta e pausada no segundo em que parou.
pub fn restore_queue(
    tracks: &[Track],
    index: usize,
    position: f64,
    source: Option<PlaySource>,
    shuffle: bool,
    repeat: Repeat,
    auto: &[String],
) {
    let fallback = PlaySource::new(SourceKind::Single, None, "Escutify");
    let items: Vec<QueueItem> = tracks
        .iter()
        .map(|t| QueueItem { autoplay: auto.contains(&t.id), ..to_item(t, source.as_ref().unwrap_or(&fallback)) })
        .collect();
    if index >= items.len() {
        return;
    }
    RESTORING.set(true);
    ORIGINAL.with(|o| *o.borrow_mut() = items.clone());
    {
        let mut ui = UI.write();
        ui.source = source;
        ui.shuffle = shuffle;
        ui.repeat = repeat;
    }
    *QUEUE.write() = Queue { items, index: Some(index) };
    load_current(position, false);
    spawn_forever(async {
        rt::sleep(1500).await;
        RESTORING.set(false);
    });
}

/// Esvazia a fila (ex.: desconectar).
pub fn reset() {
    next_gen();
    js("window.__esc && window.__esc.stop()".into());
    *QUEUE.write() = Queue::default();
    *PLAYBACK.write() = Playback { state: State::None, play_when_ready: false };
    *PROGRESS.write() = Progress::default();
}

// ── eventos do `<audio>` ──

pub fn on_media_event(kind: &str, msg: &Value) {
    if msg.get("g").and_then(Value::as_u64) != Some(LOAD_GEN.get()) {
        return;
    }
    let num = |k: &str| msg.get(k).and_then(Value::as_f64).unwrap_or(0.0);
    match kind {
        "playing" => {
            ERRORS.set(0);
            set_state(State::Playing);
            update_progress(num("pos"), num("dur"), num("buf"));
            crate::session::save(crate::session::Mode::Now);
        }
        "pause" => {
            let state = PLAYBACK.peek().state;
            if !matches!(state, State::Ended | State::Error) {
                set_state(State::Paused);
            }
            crate::session::save(crate::session::Mode::Now);
        }
        "waiting" => set_state(State::Buffering),
        "time" => {
            update_progress(num("pos"), num("dur"), num("buf"));
            // tocando: posição guardada de tempos em tempos (computador 5 s, servidor 15 s)
            if PLAYBACK.peek().playing() {
                crate::session::save(crate::session::Mode::Soft);
            }
        }
        "ended" => on_ended(),
        "error" => on_error(),
        _ => {}
    }
}

fn set_state(state: State) {
    if PLAYBACK.peek().state != state {
        PLAYBACK.write().state = state;
    }
}

fn update_progress(position: f64, duration: f64, buffered: f64) {
    let current = *PROGRESS.peek();
    let duration = if duration > 0.0 { duration } else { current.duration };
    let next = Progress { position, duration, buffered };
    if (next.position - current.position).abs() > 0.05 || next.duration != current.duration || (next.buffered - current.buffered).abs() > 0.5 {
        *PROGRESS.write() = next;
    }
}

fn on_ended() {
    if is_previewing() {
        set_state(State::Ended);
        return;
    }
    let (index, len) = {
        let q = QUEUE.peek();
        (q.index, q.items.len())
    };
    let Some(index) = index else { return };
    match UI.peek().repeat {
        Repeat::Track => {
            seek(0.0);
            play();
        }
        _ if index + 1 < len => set_active(index + 1, true),
        Repeat::Queue if len > 0 => set_active(0, true),
        _ => {
            set_state(State::Ended);
            // a fila acabou sem dar tempo de emendar (ex.: rádio falhou antes): tenta de novo e toca
            continue_with_radio(true);
        }
    }
}

/// Faixa que não toca (sem match, YouTube bloqueou…): explica o motivo e pula para a
/// próxima, mas para depois de 3 erros seguidos para não varrer a fila inteira.
fn on_error() {
    set_state(State::Error);
    if is_previewing() {
        return;
    }
    let Some(current) = active() else { return };
    let track_id = current.track.id.clone();
    let title = current.track.title.clone();
    spawn_forever(async move {
        let reason = api::explain_playback_error(track_id).await;
        toast(
            match reason {
                Some(r) => format!("Não tocou “{title}”: {r}"),
                None => format!("Não tocou “{title}”"),
            },
            Tone::Error,
        );
    });
    ERRORS.set(ERRORS.get() + 1);
    if ERRORS.get() > 3 {
        return;
    }
    let (index, len) = {
        let q = QUEUE.peek();
        (q.index, q.items.len())
    };
    if let Some(index) = index.filter(|i| i + 1 < len) {
        let gen = LOAD_GEN.get();
        spawn_forever(async move {
            rt::sleep(1500).await;
            if LOAD_GEN.get() == gen && QUEUE.peek().index == Some(index) {
                set_active(index + 1, true);
            }
        });
    }
}

/// Controles de mídia do sistema (teclas de mídia, overlay do Windows) e atalhos.
pub fn on_remote(action: &str, msg: &Value) {
    match action {
        "play" => play(),
        "pause" | "stop" => pause(),
        "toggle" => toggle(),
        "nexttrack" => skip_next(),
        "previoustrack" => smart_previous(),
        "seekto" => {
            if let Some(pos) = msg.get("pos").and_then(Value::as_f64) {
                seek(pos);
            }
        }
        _ => {}
    }
}

// ── prévia de versão ──
// 30 s a partir de ~35% da música. O player tem uma fila só, então a prévia guarda a
// fila atual (música, posição, tocando ou não), toca o trecho e devolve tudo como
// estava ao terminar.

pub fn toggle_preview(video_id: String, duration: Option<f64>) {
    if PREVIEW.peek().video_id.as_deref() == Some(video_id.as_str()) {
        stop_preview();
    } else {
        spawn_forever(start_preview(video_id, duration));
    }
}

async fn start_preview(video_id: String, duration: Option<f64>) {
    let mine = PREVIEW_GEN.get() + 1;
    PREVIEW_GEN.set(mine);
    *PREVIEW.write() = PreviewState { video_id: Some(video_id.clone()), loading: true };
    if SAVED.with(|s| s.borrow().is_none()) {
        let saved = Saved {
            queue: QUEUE.peek().clone(),
            position: PROGRESS.peek().position,
            playing: PLAYBACK.peek().playing(),
            repeat: UI.peek().repeat,
        };
        SAVED.with(|s| *s.borrow_mut() = Some(saved));
    }
    *QUEUE.write() = Queue::default();
    let gen = next_gen();
    let start = duration.map(|d| (d * START_AT).floor()).unwrap_or(30.0);
    js(format!(
        "window.__esc && window.__esc.load({gen}, {}, {start}, true, {{\"title\":\"Prévia\",\"artist\":\"Escutify\"}})",
        Value::String(api::preview_url(&video_id))
    ));
    *PLAYBACK.write() = Playback { state: State::Loading, play_when_ready: true };
    *PROGRESS.write() = Progress::default();

    // o servidor leva alguns segundos para preparar: os 30 s contam a partir do som
    let deadline = rt::now_ms() + 60_000.0;
    while PREVIEW_GEN.get() == mine && rt::now_ms() < deadline {
        match PLAYBACK.peek().state {
            State::Playing => break,
            State::Error => {
                stop_preview();
                return;
            }
            _ => {}
        }
        rt::sleep(300).await;
    }
    if PREVIEW_GEN.get() != mine {
        return;
    }
    PREVIEW.write().loading = false;
    rt::sleep(PREVIEW_SECONDS * 1000).await;
    if PREVIEW_GEN.get() == mine {
        stop_preview();
    }
}

/// Para a prévia e devolve a fila como estava (de onde parou, tocando se estava tocando).
pub fn stop_preview() {
    PREVIEW_GEN.set(PREVIEW_GEN.get() + 1);
    let was_previewing = is_previewing();
    if was_previewing {
        *PREVIEW.write() = PreviewState::default();
    }
    let restore = SAVED.with(|s| s.borrow_mut().take());
    if !was_previewing && restore.is_none() {
        return;
    }
    reset();
    let Some(restore) = restore else { return };
    if restore.queue.items.is_empty() {
        return;
    }
    RESTORING.set(true);
    UI.write().repeat = restore.repeat;
    let has_index = restore.queue.index.is_some();
    *QUEUE.write() = restore.queue;
    if has_index {
        load_current(restore.position, restore.playing);
    }
    spawn_forever(async {
        rt::sleep(1500).await;
        RESTORING.set(false);
    });
}
