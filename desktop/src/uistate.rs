//! Estado da interface compartilhado: avisos, folhas (sheets), diálogos e a pergunta de nome.

use std::cell::RefCell;

use dioxus::prelude::*;
use tokio::sync::oneshot;

use crate::api::{self, Track, TrackArtist};
use crate::nav::{self, ArtistParams};
use crate::player::PlaySource;

// ── avisos ──

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Tone {
    Info,
    Success,
    Error,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Toast {
    pub id: u64,
    pub message: String,
    pub tone: Tone,
}

pub static TOAST: GlobalSignal<Option<Toast>> = Signal::global(|| None);

thread_local! {
    static NEXT_ID: RefCell<u64> = const { RefCell::new(0) };
}

pub fn next_id() -> u64 {
    NEXT_ID.with(|n| {
        let mut n = n.borrow_mut();
        *n += 1;
        *n
    })
}

pub fn toast(message: impl Into<String>, tone: Tone) {
    *TOAST.write() = Some(Toast { id: next_id(), message: message.into(), tone });
}

// ── folhas ──

/// Folha de ações de uma faixa (curtir, tocar a seguir, trocar versão…), uma só no app.
pub static TRACK_ACTIONS: GlobalSignal<Option<(Track, PlaySource)>> = Signal::global(|| None);
/// Menu do "+": criar playlist ou importar por link.
pub static ADD_MENU: GlobalSignal<bool> = Signal::global(|| false);
/// Folha de criar playlist (nome + ícone).
pub static CREATE_PLAYLIST: GlobalSignal<bool> = Signal::global(|| false);

pub fn open_track_actions(track: Track, source: PlaySource) {
    *TRACK_ACTIONS.write() = Some((track, source));
}

// ── artistas ──

/// O servidor tem as rotas de artista? Servidor antigo responde 404: sem aba nem links.
pub static ARTISTS_SUPPORTED: GlobalSignal<bool> = Signal::global(|| true);
/// Faixa com mais de um artista ("feat"): qual abrir.
pub static ARTIST_PICKER: GlobalSignal<Option<Vec<TrackArtist>>> = Signal::global(|| None);

/// Uma vez por conexão. Com menos de 2 letras a busca devolve [] sem ir ao YouTube.
pub fn check_artists_support() {
    spawn(async {
        if let Err(err) = api::catalog_artists(String::new()).await {
            if err.status == 404 {
                *ARTISTS_SUPPORTED.write() = false;
            }
        }
    });
}

/// "Ir para o artista": com um, abre direto; com mais, pergunta qual.
pub fn go_to_artist(track: &Track) {
    let mut artists = track.artist_refs();
    if artists.len() > 1 {
        *ARTIST_PICKER.write() = Some(artists);
    } else if let Some(artist) = artists.pop() {
        open_track_artist(artist);
    }
}

pub fn open_track_artist(artist: TrackArtist) {
    nav::open_artist(ArtistParams { id: artist.id, name: artist.name, image: None });
}

// ── pergunta de nome (nome repetido ou renomear) ──

#[derive(Clone, Debug, PartialEq)]
pub enum NameAnswer {
    Name(String),
    Keep,
}

#[derive(Clone, Debug, PartialEq)]
pub struct NamePrompt {
    pub id: u64,
    pub title: String,
    pub initial: String,
    pub confirm_label: String,
    /// mostra "Manter nome igual" (nome repetido)
    pub keep_label: Option<String>,
}

pub static NAME_PROMPT: GlobalSignal<Option<NamePrompt>> = Signal::global(|| None);

thread_local! {
    static NAME_REPLY: RefCell<Option<oneshot::Sender<Option<NameAnswer>>>> = const { RefCell::new(None) };
    static ALERT_REPLY: RefCell<Option<oneshot::Sender<Option<usize>>>> = const { RefCell::new(None) };
}

pub async fn ask_name(title: String, initial: String, confirm_label: &str, keep_label: Option<&str>) -> Option<NameAnswer> {
    let (tx, rx) = oneshot::channel();
    NAME_REPLY.with(|r| *r.borrow_mut() = Some(tx));
    *NAME_PROMPT.write() = Some(NamePrompt {
        id: next_id(),
        title,
        initial,
        confirm_label: confirm_label.into(),
        keep_label: keep_label.map(Into::into),
    });
    rx.await.ok().flatten()
}

pub fn answer_name(answer: Option<NameAnswer>) {
    if let Some(tx) = NAME_REPLY.with(|r| r.borrow_mut().take()) {
        let _ = tx.send(answer);
    }
    *NAME_PROMPT.write() = None;
}

// ── diálogo (equivalente ao Alert.alert) ──

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ButtonStyle {
    Cancel,
    Default,
    Destructive,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AlertSpec {
    pub id: u64,
    pub title: String,
    pub message: Option<String>,
    pub buttons: Vec<(String, ButtonStyle)>,
}

pub static ALERT: GlobalSignal<Option<AlertSpec>> = Signal::global(|| None);

/// Mostra o diálogo e devolve o índice do botão escolhido (None = fechou sem escolher).
pub async fn alert(title: impl Into<String>, message: Option<String>, buttons: &[(&str, ButtonStyle)]) -> Option<usize> {
    let (tx, rx) = oneshot::channel();
    if let Some(previous) = ALERT_REPLY.with(|r| r.borrow_mut().replace(tx)) {
        let _ = previous.send(None);
    }
    *ALERT.write() = Some(AlertSpec {
        id: next_id(),
        title: title.into(),
        message,
        buttons: buttons.iter().map(|(l, s)| (l.to_string(), *s)).collect(),
    });
    rx.await.ok().flatten()
}

pub fn answer_alert(choice: Option<usize>) {
    if let Some(tx) = ALERT_REPLY.with(|r| r.borrow_mut().take()) {
        let _ = tx.send(choice);
    }
    *ALERT.write() = None;
}

/// Esc / voltar: fecha primeiro o que estiver por cima (diálogo, folhas globais).
pub fn dismiss_top() -> bool {
    if ALERT.peek().is_some() {
        answer_alert(None);
        return true;
    }
    if NAME_PROMPT.peek().is_some() {
        answer_name(None);
        return true;
    }
    if TRACK_ACTIONS.peek().is_some() {
        *TRACK_ACTIONS.write() = None;
        return true;
    }
    if ARTIST_PICKER.peek().is_some() {
        *ARTIST_PICKER.write() = None;
        return true;
    }
    if *CREATE_PLAYLIST.peek() {
        *CREATE_PLAYLIST.write() = false;
        return true;
    }
    if *ADD_MENU.peek() {
        *ADD_MENU.write() = false;
        return true;
    }
    crate::ui::sheet::close_local_top()
}
