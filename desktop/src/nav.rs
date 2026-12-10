//! Navegação: cada aba tem sua pilha (raiz → playlist → …), como no Spotify — a barra
//! de abas e o mini player continuam visíveis. Telas "de cima" (Tocando agora, Fila,
//! Ajustes…) abrem por cima de tudo, na pilha raiz.

use dioxus::prelude::*;

use crate::api::Track;
use crate::uistate::next_id;

#[derive(Clone, Debug, PartialEq)]
pub struct PlaylistParams {
    pub id: String,
    pub name: Option<String>,
    pub color: Option<String>,
    pub image: Option<String>,
}

/// Artista do YouTube Music. Sem id (faixa importada do Spotify): a tela acha pelo nome.
#[derive(Clone, Debug, PartialEq)]
pub struct ArtistParams {
    pub id: Option<String>,
    pub name: String,
    pub image: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Route {
    // dentro das abas
    Home,
    Search,
    Library,
    Playlist(PlaylistParams),
    Liked,
    LastPlayed,
    /// playlist do YouTube Music achada na busca (ainda não salva)
    CatalogPlaylist { id: String, name: Option<String>, image: Option<String> },
    Artist(ArtistParams),
    /// "rádio" da música: ela e as parecidas (YouTube Music)
    Radio(Box<Track>),
    // por cima das abas
    NowPlaying,
    Queue,
    AddPlaylist,
    ChooseVersion(Box<Track>),
    Settings,
    Access,
    DownloadQueue,
    Person(String),
    PersonPlaylist(PlaylistParams),
}

impl Route {
    fn is_root(&self) -> bool {
        matches!(
            self,
            Route::NowPlaying
                | Route::Queue
                | Route::AddPlaylist
                | Route::ChooseVersion(_)
                | Route::Settings
                | Route::Access
                | Route::DownloadQueue
                | Route::Person(_)
                | Route::PersonPlaylist(_)
        )
    }

    /// animação de entrada (igual às opções do navigator do app)
    pub fn enter(&self) -> &'static str {
        match self {
            Route::NowPlaying | Route::Queue | Route::AddPlaylist => "enter-up",
            Route::Home | Route::Search | Route::Library => "",
            _ => "enter-right",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Screen {
    pub key: u64,
    pub route: Route,
}

fn screen(route: Route) -> Screen {
    Screen { key: next_id(), route }
}

#[derive(Clone, Debug, PartialEq)]
pub struct NavState {
    pub tab: usize,
    pub tabs: [Vec<Screen>; 3],
    pub root: Vec<Screen>,
}

impl NavState {
    fn initial() -> Self {
        Self { tab: 0, tabs: [vec![screen(Route::Home)], vec![screen(Route::Search)], vec![screen(Route::Library)]], root: vec![] }
    }

    pub fn top_root(&self) -> Option<&Route> {
        self.root.last().map(|s| &s.route)
    }
}

pub static NAV: GlobalSignal<NavState> = Signal::global(NavState::initial);

pub fn push(route: Route) {
    let mut nav = NAV.write();
    let tab = nav.tab;
    let stack = if route.is_root() { &mut nav.root } else { &mut nav.tabs[tab] };
    if stack.last().map(|s| &s.route) == Some(&route) {
        return;
    }
    stack.push(screen(route));
}

pub fn back() {
    let mut nav = NAV.write();
    if nav.root.pop().is_some() {
        return;
    }
    let tab = nav.tab;
    if nav.tabs[tab].len() > 1 {
        nav.tabs[tab].pop();
    }
}

/// Toque numa aba: troca de aba; na aba atual, volta para a raiz dela.
pub fn select_tab(index: usize) {
    let mut nav = NAV.write();
    if nav.tab == index {
        nav.tabs[index].truncate(1);
    } else {
        nav.tab = index;
    }
}

/// Abre a playlist na aba Biblioteca, fechando o que estiver por cima.
pub fn open_playlist(id: String, name: String) {
    let mut nav = NAV.write();
    nav.root.clear();
    nav.tab = 2;
    nav.tabs[2].push(screen(Route::Playlist(PlaylistParams { id, name: Some(name), color: None, image: None })));
}

/// Fecha o modal e abre a playlist na aba Início (depois de importar).
pub fn reset_to_home_playlist(params: PlaylistParams) {
    let mut nav = NAV.write();
    nav.root.clear();
    nav.tab = 0;
    nav.tabs[0] = vec![screen(Route::Home), screen(Route::Playlist(params))];
}

/// Abre o artista na aba atual, fechando o que estiver por cima (Tocando agora, Fila…).
pub fn open_artist(params: ArtistParams) {
    let mut nav = NAV.write();
    nav.root.clear();
    let tab = nav.tab;
    // já é a tela de cima (ex.: "Ir para o artista" numa faixa da página dele)
    if let Some(Route::Artist(top)) = nav.tabs[tab].last().map(|s| &s.route) {
        if (top.id.is_some() && top.id == params.id) || top.name == params.name {
            return;
        }
    }
    nav.tabs[tab].push(screen(Route::Artist(params)));
}

/// Abre o "rádio" da música na aba atual, fechando o que estiver por cima.
pub fn open_radio(track: Track) {
    let mut nav = NAV.write();
    nav.root.clear();
    let tab = nav.tab;
    if let Some(Route::Radio(top)) = nav.tabs[tab].last().map(|s| &s.route) {
        if top.id == track.id {
            return;
        }
    }
    nav.tabs[tab].push(screen(Route::Radio(Box::new(track))));
}

/// Tira a tela da pilha da aba, esteja onde estiver (ex.: artista que não foi achado).
pub fn dismiss(route: &Route) {
    let mut nav = NAV.write();
    for stack in nav.tabs.iter_mut() {
        if let Some(pos) = stack.iter().rposition(|s| &s.route == route) {
            if pos > 0 {
                stack.remove(pos);
            }
            return;
        }
    }
}

pub fn reset() {
    *NAV.write() = NavState::initial();
}

pub fn is_top_root(route: &Route) -> bool {
    NAV.peek().top_root() == Some(route)
}
