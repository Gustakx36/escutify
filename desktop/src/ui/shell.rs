//! Raiz do app: tema (cor de destaque), Entrar ou o app conectado, abas com pilhas,
//! telas por cima, mini player e o que flutua (folhas, diálogos, avisos).

use dioxus::prelude::*;

use crate::format::{hex_to_rgb, mix};
use crate::live::{start_live_sync, stop_live_sync};
use crate::nav::{self, Route, Screen, NAV};
use crate::offline::use_offline_cover;
use crate::player::{self, QueueItem, PLAYBACK, PROGRESS, QUEUE};
use crate::settings::SETTINGS;
use crate::theme::{BG, TEXT, TEXT_FAINT};
use crate::ui::kit::*;
use crate::ui::overlays::*;
use crate::ui::rows::LikeButton;
use crate::ui::screens::*;
use crate::uistate::check_artists_support;
use crate::{bridge, update};

#[component]
pub fn App() -> Element {
    use_hook(bridge::start);
    let (connected, accent) = {
        let s = SETTINGS.read();
        (s.connected(), s.accent())
    };
    let [r, g, b] = hex_to_rgb(accent.color);
    let style = format!(
        "--accent:{};--accent-deep:{};--ink:{};--accent-rgb:{},{},{}",
        accent.color, accent.deep, accent.ink, r as u8, g as u8, b as u8
    );
    rsx! {
        div { class: "app", style: "{style}",
            if connected {
                Main {}
            } else {
                setup::SetupScreen {}
            }
            AlertHost {}
            ToastHost {}
        }
    }
}

#[component]
fn Main() -> Element {
    // tempo real (downloads, contadores) enquanto está conectado
    use_hook(start_live_sync);
    // volta o que estava tocando quando o app fechou (pausado, no mesmo segundo)
    use_hook(crate::session::restore);
    use_drop(stop_live_sync);
    // versão nova do app: ao abrir e de tempos em tempos
    use_hook(update::start_checks);
    // servidor antigo (sem rotas de artista): esconde a aba Artistas e os links
    use_hook(check_artists_support);
    let nav = NAV.read();
    let tab = nav.tab;
    let tabs = nav.tabs.clone();
    let root = nav.root.clone();
    drop(nav);
    rsx! {
        div { class: "layer",
            for (i , stack) in tabs.into_iter().enumerate() {
                div { key: "tab{i}", class: if i == tab { "layer tab-in" } else { "layer inactive" },
                    {stack_view(stack)}
                }
            }
            TabBar {}
        }
        {stack_view(root)}
        TrackActionsSheet {}
        ArtistPickerSheet {}
        AddMenuSheet {}
        CreatePlaylistSheet {}
        NamePromptSheet {}
    }
}

fn stack_view(stack: Vec<Screen>) -> Element {
    let last = stack.len().saturating_sub(1);
    rsx! {
        for (j , screen) in stack.into_iter().enumerate() {
            RouteView { key: "{screen.key}", route: screen.route, hidden: j != last }
        }
    }
}

#[component]
fn RouteView(route: Route, hidden: bool) -> Element {
    let class = format!("screen {}{}", route.enter(), if hidden { " hidden" } else { "" });
    let content = match route {
        Route::Home => rsx! { home::HomeScreen {} },
        Route::Search => rsx! { search::SearchScreen {} },
        Route::Library => rsx! { library::LibraryScreen {} },
        Route::Playlist(params) => rsx! { playlist::PlaylistScreen { params, read_only: false } },
        Route::PersonPlaylist(params) => rsx! { playlist::PlaylistScreen { params, read_only: true } },
        Route::Liked => rsx! { liked::LikedScreen {} },
        Route::LastPlayed => rsx! { liked::LastPlayedScreen {} },
        Route::CatalogPlaylist { id, name, image } => rsx! { catalog::CatalogPlaylistScreen { id, name, image } },
        Route::Artist(params) => rsx! { artist::ArtistScreen { params } },
        Route::Radio(track) => rsx! { radio::RadioScreen { track: *track } },
        Route::NowPlaying => rsx! { now_playing::NowPlayingScreen {} },
        Route::Queue => rsx! { queue::QueueScreen {} },
        Route::AddPlaylist => rsx! { add_playlist::AddPlaylistScreen {} },
        Route::ChooseVersion(track) => rsx! { choose_version::ChooseVersionScreen { track: *track } },
        Route::Settings => rsx! { settings::SettingsScreen {} },
        Route::Access => rsx! { access::AccessScreen {} },
        Route::DownloadQueue => rsx! { download_queue::DownloadQueueScreen {} },
        Route::Person(name) => rsx! { person::PersonScreen { name } },
    };
    rsx! {
        div { class: "{class}", {content} }
    }
}

const TABS: [(&str, &str); 3] = [("Início", "house"), ("Buscar", "search"), ("Biblioteca", "library-big")];

#[component]
fn TabBar() -> Element {
    let tab = use_memo(|| NAV.read().tab);
    rsx! {
        div { class: "tabbar",
            // degradê só na faixa acima das abas; as abas têm fundo sólido
            div { class: "fade" }
            MiniPlayer {}
            div { class: "tabs",
                for (i , (label , icon)) in TABS.into_iter().enumerate() {
                    div { key: "{i}", class: "tab press ps90", onclick: move |_| nav::select_tab(i),
                        Icon {
                            name: icon,
                            size: 25.0,
                            color: if tab() == i { TEXT } else { TEXT_FAINT },
                            stroke: if tab() == i { 2.4 } else { 2.0 },
                        }
                        span { class: if tab() == i { "t-caption" } else { "t-caption c-faint" }, "{label}" }
                        div { class: "tab-dot", style: if tab() == i { "background:var(--accent)" } else { "" } }
                    }
                }
            }
        }
    }
}

#[component]
fn MiniPlayer() -> Element {
    let current = use_memo(|| QUEUE.read().current().cloned());
    let Some(item) = current() else { return rsx! {} };
    rsx! {
        MiniPlayerContent { key: "{item.uid}", item: item.clone() }
    }
}

#[component]
fn MiniPlayerContent(item: QueueItem) -> Element {
    let local_cover = use_offline_cover(&item.track.id);
    let deep = SETTINGS.read().accent().deep;
    let track = item.track.clone();
    let playback = PLAYBACK();
    let progress = PROGRESS();
    let ratio = if progress.duration > 0.0 { (progress.position / progress.duration).min(1.0) } else { 0.0 };
    let background = mix(track.color.as_deref().unwrap_or(deep), BG, 0.42);
    let playing = playback.playing();
    rsx! {
        div { class: "mini press ps985", style: "background:{background}", onclick: move |_| nav::push(Route::NowPlaying),
            Artwork { uri: local_cover.or(track.image_small.clone()).or(track.image.clone()), size: 42.0, radius: 6.0, color: track.color.clone() }
            div { class: "mini-text",
                span { class: "t-label l1", "{track.title}" }
                div { class: "line5",
                    PhoneBadge { track_id: track.id.clone(), size: 12.0 }
                    span { class: "t-caption c-muted l1 shrink", "{track.artist}" }
                }
            }
            LikeButton { track: track.clone(), size: 21.0 }
            if playback.buffering() {
                div { class: "mini-spin", Spinner {} }
            } else {
                IconButton {
                    icon: pick(playing, "pause", "play"),
                    size: 24.0,
                    fill: TEXT,
                    stroke: 0.0,
                    label: if playing { "Pausar" } else { "Tocar" },
                    onclick: move |_| player::toggle(),
                }
            }
            div { class: "mini-track",
                div { class: "mini-progress", style: "width:{ratio * 100.0}%" }
            }
        }
    }
}
