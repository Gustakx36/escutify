use dioxus::prelude::*;

use crate::api::{self, Playlist, Track};
use crate::format::initial;
use crate::live::{nudge_live, seed_playlists, seed_tracks};
use crate::nav::{self, PlaylistParams, Route};
use crate::offline::ITEMS;
use crate::player::{self, use_active_id, use_has_active, use_is_playing, PlaySource, SourceKind};
use crate::resources::{invalidate, use_cached, use_on_data};
use crate::settings::SETTINGS;
use crate::theme::DANGER;
use crate::ui::collection::bottom_space;
use crate::ui::kit::*;
use crate::ui::overlays::{confirm_remove_playlist, freed_message};
use crate::ui::rows::{PlaylistRow, TrackRow};
use crate::ui::screens::search::ArtistRow;
use crate::ui::sheet::{Sheet, SheetItem};
use crate::uistate::{open_track_actions, toast, Tone, ADD_MENU};

#[derive(Clone, Copy, PartialEq)]
enum Filter {
    Playlists,
    Artists,
    Songs,
    Computer,
}

const FILTERS: [(Filter, &str); 4] = [
    (Filter::Playlists, "Playlists"),
    (Filter::Artists, "Artistas"),
    (Filter::Songs, "Músicas"),
    (Filter::Computer, "No computador"),
];

#[component]
pub fn LibraryScreen() -> Element {
    let user = SETTINGS.read().user.clone();
    let mut filter = use_signal(|| Filter::Playlists);
    rsx! {
        div { class: "lib-header",
            div { class: "avatar", style: "width:34px;height:34px",
                span { class: "t-subtitle", "{initial(&user, 'E')}" }
            }
            span { class: "t-display flex1", "Sua biblioteca" }
            IconButton { icon: "plus", size: 26.0, label: "Adicionar playlist", onclick: move |_| *ADD_MENU.write() = true }
        }
        div { class: "chips",
            for (key , label) in FILTERS {
                div { key: "{label}", class: if filter() == key { "chip on press" } else { "chip press" }, onclick: move |_| filter.set(key),
                    span { class: "t-label", "{label}" }
                }
            }
        }
        if filter() == Filter::Playlists {
            PlaylistsList {}
        } else if filter() == Filter::Artists {
            ArtistsList {}
        } else {
            SongsList { computer: filter() == Filter::Computer }
        }
    }
}

#[component]
fn PlaylistsList() -> Element {
    let is_admin = SETTINGS.read().is_admin();
    let has_active = use_has_active();
    let playlists = use_cached("playlists".into(), api::playlists);
    use_on_data(&playlists.data, |list: &Vec<Playlist>| seed_playlists(list));
    let mut selected = use_signal(|| None::<Playlist>);

    let mut save_all = move |p: Playlist| {
        selected.set(None);
        spawn_forever(async move {
            match api::download_playlist(p.id.clone()).await {
                Ok(r) => {
                    nudge_live();
                    toast(if r.queued > 0 { format!("{} músicas na fila do servidor", r.queued) } else { "Tudo já está salvo".into() }, Tone::Success);
                }
                Err(err) => toast(err.message, Tone::Error),
            }
        });
    };
    let mut remove = move |p: Playlist| {
        selected.set(None);
        spawn_forever(async move {
            let Some(audio) = confirm_remove_playlist(&p.name, is_admin).await else { return };
            match api::delete_playlist(p.id.clone(), audio).await {
                Ok(freed) => {
                    toast(freed_message("Playlist removida", &freed), Tone::Success);
                    invalidate(&["home", "playlists", "library:"]);
                }
                Err(err) => toast(err.message, Tone::Error),
            }
        });
    };

    let list = playlists.data.clone();
    rsx! {
        div { class: "scroll", style: "padding-bottom:{bottom_space(has_active())}px",
            div { class: "lrow press ps98 hov", onclick: move |_| nav::push(Route::LastPlayed),
                LastPlayedCover { size: 60.0 }
                div { class: "lrow-text",
                    span { class: "t-strong", "Últimas tocadas" }
                    span { class: "t-caption c-muted", "Fora das playlists · as 20 mais recentes" }
                }
            }
            div { class: "lrow press ps98 hov", onclick: move |_| nav::push(Route::Liked),
                LikedCover { size: 60.0 }
                div { class: "lrow-text",
                    span { class: "t-strong", "Músicas curtidas" }
                    span { class: "t-caption c-muted", "Playlist" }
                }
            }
            if let Some(list) = list {
                if list.is_empty() {
                    EmptyState {
                        icon: "library-big",
                        title: "Nenhuma playlist",
                        message: "Adicione uma playlist pública do Spotify.",
                        action: "Adicionar playlist",
                        on_action: move |_| *ADD_MENU.write() = true,
                    }
                }
                for p in list.iter().cloned() {
                    LibraryPlaylistRow { key: "{p.id}", playlist: p.clone(), on_long_press: move |pl| selected.set(Some(pl)) }
                }
            }
        }
        if let Some(p) = selected() {
            Sheet { on_close: move |_| selected.set(None),
                span { class: "t-subtitle l1 sheet-title", "{p.name}" }
                SheetItem {
                    icon: "cloud-download",
                    label: "Salvar tudo no servidor",
                    onclick: {
                        let p = p.clone();
                        move |_| save_all(p.clone())
                    },
                }
                SheetItem { icon: "trash-2", label: "Apagar playlist", color: DANGER, onclick: move |_| remove(p.clone()) }
            }
        }
    }
}

/// Artistas seguidos (botão Seguir na página do artista).
#[component]
fn ArtistsList() -> Element {
    let has_active = use_has_active();
    let artists = use_cached("artists".into(), api::followed_artists);
    let list = artists.data.clone();
    rsx! {
        div { class: "scroll", style: "padding-bottom:{bottom_space(has_active())}px",
            if let Some(list) = list {
                if list.is_empty() {
                    EmptyState { icon: "mic-vocal", title: "Nenhum artista", message: "Abra um artista e clique em Seguir: ele fica aqui." }
                }
                for a in list.iter().cloned() {
                    ArtistRow { key: "{a.id}", artist: a.clone() }
                }
            } else if let Some(error) = artists.error.clone() {
                EmptyState { icon: "mic-vocal", title: "Não deu para carregar", message: error.message, action: "Tentar de novo", on_action: move |_| artists.refresh() }
            }
        }
    }
}

/// Todas as músicas da biblioteca (playlists + curtidas), salvas no servidor ou não.
#[component]
fn SongsList(computer: bool) -> Element {
    let has_active = use_has_active();
    let active_id = use_active_id();
    let playing = use_is_playing();
    let library = use_cached("library:tracks".into(), api::library_tracks);
    use_on_data(&library.data, |list: &Vec<Track>| seed_tracks(list, false));
    // "No computador" vem do próprio computador: funciona sem internet
    let offline = use_memo(move || {
        let mut items: Vec<_> = ITEMS.read().values().cloned().collect();
        items.sort_by(|a, b| b.downloaded_at.total_cmp(&a.downloaded_at));
        items.into_iter().map(|i| i.track).collect::<Vec<Track>>()
    });
    let items: std::rc::Rc<Vec<Track>> =
        std::rc::Rc::new(if computer { offline() } else { library.data.as_deref().cloned().unwrap_or_default() });
    let loaded = library.data.is_some() || computer;
    let source = PlaySource::new(SourceKind::Library, None, if computer { "No computador" } else { "Músicas" });
    let active_id = active_id();
    let playing = playing();
    let count = items.len();
    rsx! {
        div { class: "scroll", style: "padding-bottom:{bottom_space(has_active())}px",
            if loaded {
                span { class: "t-caption c-muted count", "{count} músicas" }
                if items.is_empty() {
                    EmptyState {
                        icon: "music",
                        title: "Nada por aqui",
                        message: if computer { "Nenhuma música baixada no computador." } else { "Nenhuma música ainda." },
                    }
                }
            }
            for track in items.iter().cloned() {
                TrackRow {
                    key: "{track.id}",
                    active: active_id.as_deref() == Some(track.id.as_str()),
                    playing: playing && active_id.as_deref() == Some(track.id.as_str()),
                    track: track.clone(),
                    on_press: {
                        let list = items.clone();
                        let source = source.clone();
                        move |t: Track| {
                            let index = list.iter().position(|x| x.id == t.id).unwrap_or(0);
                            player::play_tracks(&list, index, source.clone(), None);
                        }
                    },
                    on_more: {
                        let source = source.clone();
                        move |t: Track| open_track_actions(t, source.clone())
                    },
                }
            }
        }
    }
}

#[component]
fn LibraryPlaylistRow(playlist: Playlist, on_long_press: EventHandler<Playlist>) -> Element {
    let open = playlist.clone();
    let hold = playlist.clone();
    rsx! {
        PlaylistRow {
            playlist: playlist.clone(),
            onclick: move |_| {
                nav::push(Route::Playlist(PlaylistParams {
                    id: open.id.clone(),
                    name: Some(open.name.clone()),
                    color: open.color.clone(),
                    image: open.image.clone(),
                }))
            },
            on_long_press: move |_| on_long_press.call(hold.clone()),
        }
    }
}
