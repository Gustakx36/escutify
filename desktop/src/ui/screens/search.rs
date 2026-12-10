use std::rc::Rc;

use dioxus::prelude::*;

use crate::api::{self, ArtistSummary, CatalogPlaylist, Playlist, SearchResult, Track};
use crate::format::{mix, plural};
use crate::live::seed_tracks;
use crate::nav::{self, PlaylistParams, Route};
use crate::player::{self, use_active_id, use_has_active, use_is_playing, PlaySource, SourceKind};
use crate::resources::use_cached;
use crate::rt;
use crate::theme::{BG, TEXT_MUTED};
use crate::ui::collection::bottom_space;
use crate::ui::kit::*;
use crate::ui::rows::{PlaylistRow, TrackRow};
use crate::ui::screens::artist::open_artist;
use crate::uistate::{open_track_actions, ARTISTS_SUPPORTED};

#[derive(Clone, Copy, PartialEq)]
enum Tab {
    Songs,
    Playlists,
    Artists,
}

// a biblioteca é local (barato); o catálogo é o YouTube: espera parar de digitar
const LIBRARY_DELAY: u64 = 200;
const CATALOG_DELAY: u64 = 700;

fn open_playlist(p: &Playlist) {
    nav::push(Route::Playlist(PlaylistParams { id: p.id.clone(), name: Some(p.name.clone()), color: p.color.clone(), image: p.image.clone() }));
}

#[component]
pub fn SearchScreen() -> Element {
    let has_active = use_has_active();
    let active_id = use_active_id();
    let playing = use_is_playing();
    let mut query = use_signal(String::new);
    let mut tab = use_signal(|| Tab::Songs);
    let mut library = use_signal(|| None::<SearchResult>);
    let mut catalog = use_signal(|| None::<Rc<Vec<Track>>>);
    let mut catalog_playlists = use_signal(|| None::<Vec<CatalogPlaylist>>);
    let mut catalog_artists = use_signal(|| None::<Vec<ArtistSummary>>);
    let mut catalog_loading = use_signal(|| false);
    let mut catalog_error = use_signal(|| None::<String>);
    let mut latest = use_signal(String::new);
    let mut generation = use_signal(|| 0u64);
    let playlists = use_cached("playlists".into(), api::playlists);

    // busca no YouTube Music só da aba aberta (cada busca conta para o limite do YouTube)
    let mut search_catalog = move |text: String, which: Tab| {
        if text.chars().count() < 2 {
            return;
        }
        let stamp = format!("{}:{text}", which as u8);
        latest.set(stamp.clone());
        catalog_loading.set(true);
        catalog_error.set(None);
        spawn(async move {
            let result = match which {
                Tab::Songs => api::catalog(text).await.map(|found| {
                    if *latest.peek() == stamp {
                        seed_tracks(&found, false);
                        catalog.set(Some(Rc::new(found)));
                    }
                }),
                Tab::Playlists => api::catalog_playlists(text).await.map(|found| {
                    if *latest.peek() == stamp {
                        catalog_playlists.set(Some(found));
                    }
                }),
                Tab::Artists => api::catalog_artists(text).await.map(|found| {
                    if *latest.peek() == stamp {
                        catalog_artists.set(Some(found));
                    }
                }),
            };
            if *latest.peek() == stamp {
                if let Err(err) = result {
                    // servidor antigo: a aba some (o efeito abaixo volta para Músicas)
                    if which == Tab::Artists && err.status == 404 {
                        *ARTISTS_SUPPORTED.write() = false;
                    }
                    catalog_error.set(Some(err.message));
                }
                catalog_loading.set(false);
            }
        });
    };

    use_effect(move || {
        if !ARTISTS_SUPPORTED() && *tab.peek() == Tab::Artists {
            tab.set(Tab::Songs);
        }
    });

    use_effect(move || {
        let q = query().trim().to_string();
        let which = tab();
        catalog.set(None);
        catalog_playlists.set(None);
        catalog_artists.set(None);
        catalog_error.set(None);
        let mine = *generation.peek() + 1;
        generation.set(mine);
        if q.is_empty() {
            latest.set(String::new());
            library.set(None);
            catalog_loading.set(false);
            return;
        }
        let q2 = q.clone();
        spawn(async move {
            rt::sleep(LIBRARY_DELAY).await;
            if *generation.peek() != mine {
                return;
            }
            // erro: mantém o último resultado
            if let Ok(found) = api::search(q2).await {
                seed_tracks(&found.tracks, false);
                library.set(Some(found));
            }
        });
        spawn(async move {
            rt::sleep(CATALOG_DELAY).await;
            if *generation.peek() == mine {
                search_catalog(q, which);
            }
        });
    });

    let q = query().trim().to_string();
    let lib_source = PlaySource::new(SourceKind::Search, None, format!("Sua biblioteca: {q}"));
    let cat_source = PlaySource::new(SourceKind::Search, None, format!("YouTube Music: {q}"));
    let active_id = active_id();
    let playing = playing();
    let lib = library();
    let lib_tracks: Rc<Vec<Track>> = Rc::new(lib.as_ref().map(|l| l.tracks.clone()).unwrap_or_default());
    let lib_playlists = lib.as_ref().map(|l| l.playlists.clone()).unwrap_or_default();
    let cat = catalog();
    let cat_playlists = catalog_playlists();
    let cat_artists = catalog_artists();
    let loading = catalog_loading();
    let error = catalog_error();
    let empty = match tab() {
        Tab::Songs => cat.as_ref().is_some_and(|c| c.is_empty()),
        Tab::Playlists => cat_playlists.as_ref().is_some_and(|c| c.is_empty()),
        Tab::Artists => cat_artists.as_ref().is_some_and(|c| c.is_empty()),
    };
    let note = if let Some(err) = error.clone() {
        Some(err)
    } else if empty && !loading && tab() == Tab::Artists {
        Some(format!("Nenhum artista encontrado para “{q}”."))
    } else if empty && !loading {
        Some(format!("Nada encontrado para “{q}”."))
    } else if q.chars().count() < 2 && !loading {
        Some("Digite pelo menos 2 letras.".to_string())
    } else {
        None
    };
    let pad = bottom_space(has_active());
    let tabs: Vec<(Tab, &str)> = [(Tab::Songs, "Músicas"), (Tab::Playlists, "Playlists"), (Tab::Artists, "Artistas")]
        .into_iter()
        .filter(|(t, _)| *t != Tab::Artists || ARTISTS_SUPPORTED())
        .collect();
    let placeholder = match tab() {
        Tab::Songs => "O que você quer ouvir?",
        Tab::Playlists => "Buscar playlists",
        Tab::Artists => "Buscar artistas",
    };

    let row = |track: Track, list: Rc<Vec<Track>>, source: PlaySource, prefix: &str| {
        let is_active = active_id.as_deref() == Some(track.id.as_str());
        let key = format!("{prefix}{}", track.id);
        let more_source = source.clone();
        rsx! {
            TrackRow {
                key: "{key}",
                active: is_active,
                playing: playing && is_active,
                track,
                on_press: move |t: Track| {
                    let index = list.iter().position(|x| x.id == t.id).unwrap_or(0);
                    player::play_tracks(&list, index, source.clone(), None);
                },
                on_more: move |t: Track| open_track_actions(t, more_source.clone()),
            }
        }
    };

    rsx! {
        span { class: "t-display search-title", "Buscar" }
        div { class: "search-input",
            Icon { name: "search", size: 20.0, color: BG }
            input {
                id: "search-input",
                value: "{query}",
                placeholder,
                spellcheck: "false",
                oninput: move |e: FormEvent| query.set(e.value()),
                onkeydown: move |e: KeyboardEvent| {
                    if e.key() == Key::Enter {
                        search_catalog(query.peek().trim().to_string(), *tab.peek());
                    }
                },
            }
            if !query().is_empty() {
                IconButton { icon: "x", size: 18.0, color: BG, onclick: move |_| query.set(String::new()) }
            }
        }
        div { class: "stabs",
            for (key , label) in tabs {
                div { key: "{label}", class: if tab() == key { "chip on press" } else { "chip press" }, onclick: move |_| tab.set(key),
                    span { class: "t-label", "{label}" }
                }
            }
        }
        if !q.is_empty() {
            div { class: "scroll", style: "padding-bottom:{pad}px",
                if tab() == Tab::Songs {
                    if !lib_tracks.is_empty() {
                        SectionHeader { title: "Na sua biblioteca" }
                        for t in lib_tracks.iter().cloned() {
                            {row(t, lib_tracks.clone(), lib_source.clone(), "l-")}
                        }
                    }
                    SectionHeader { title: "No YouTube Music", globe: true, loading }
                    if let Some(note) = note.clone() {
                        span { class: "t-body c-muted note", "{note}" }
                    }
                    if let Some(cat) = cat {
                        for t in cat.iter().cloned() {
                            {row(t, cat.clone(), cat_source.clone(), "c-")}
                        }
                    }
                } else if tab() == Tab::Playlists {
                    if !lib_playlists.is_empty() {
                        SectionHeader { title: "Na sua biblioteca" }
                        for p in lib_playlists {
                            PlaylistRow {
                                key: "p-{p.id}",
                                playlist: p.clone(),
                                onclick: {
                                    let p = p.clone();
                                    move |_| open_playlist(&p)
                                },
                            }
                        }
                    }
                    SectionHeader { title: "No YouTube Music", globe: true, loading }
                    if let Some(note) = note.clone() {
                        span { class: "t-body c-muted note", "{note}" }
                    }
                    for p in cat_playlists.unwrap_or_default() {
                        CatalogPlaylistRow { key: "cp-{p.id}", playlist: p.clone() }
                    }
                } else {
                    SectionHeader { title: "No YouTube Music", globe: true, loading }
                    if let Some(note) = note.clone() {
                        span { class: "t-body c-muted note", "{note}" }
                    }
                    for a in cat_artists.unwrap_or_default() {
                        ArtistRow { key: "a-{a.id}", artist: a.clone() }
                    }
                }
            }
        } else {
            div { class: "scroll", style: "padding-bottom:{pad}px",
                div { class: "browse",
                    if playlists.data.as_ref().is_some_and(|l| !l.is_empty()) {
                        span { class: "t-subtitle browse-title", "Suas playlists" }
                    }
                    for p in playlists.data.as_deref().cloned().unwrap_or_default() {
                        BrowseTile { key: "{p.id}", playlist: p.clone() }
                    }
                }
            }
        }
    }
}

#[component]
fn SectionHeader(title: &'static str, #[props(default)] globe: bool, #[props(default)] loading: bool) -> Element {
    rsx! {
        div { class: "sheader",
            if globe {
                Icon { name: "globe", size: 16.0, color: TEXT_MUTED }
            }
            span { class: "t-overline c-muted flex1", "{title}" }
            if loading {
                div { style: "color:var(--accent)", Spinner {} }
            }
        }
    }
}

/// Playlist do YouTube Music nos resultados (abre sem salvar).
#[component]
fn CatalogPlaylistRow(playlist: CatalogPlaylist) -> Element {
    let owner = if playlist.owner.is_empty() { String::new() } else { format!(" · {}", playlist.owner) };
    let count = playlist.count.filter(|c| *c > 0).map(|c| format!(" · {}", plural(c, "música", "músicas"))).unwrap_or_default();
    let p = playlist.clone();
    rsx! {
        div {
            class: "lrow press ps98 hov",
            onclick: move |_| nav::push(Route::CatalogPlaylist { id: p.id.clone(), name: Some(p.name.clone()), image: p.image.clone() }),
            Artwork { uri: playlist.image_small.clone().or(playlist.image.clone()), size: 60.0, radius: 6.0 }
            div { class: "lrow-text",
                span { class: "t-strong l1", "{playlist.name}" }
                span { class: "t-caption c-muted l1", "Playlist{owner}{count}" }
            }
        }
    }
}

/// Artista do YouTube Music nos resultados: foto redonda (as capas são quadradas).
#[component]
pub fn ArtistRow(artist: ArtistSummary) -> Element {
    let caption = match &artist.subscribers {
        Some(s) => format!("Artista · {s} inscritos"),
        None => "Artista".to_string(),
    };
    let a = artist.clone();
    rsx! {
        div { class: "lrow press ps98 hov", onclick: move |_| open_artist(&a),
            Artwork { uri: artist.image_small.clone().or(artist.image.clone()), size: 60.0, radius: 30.0, placeholder: "user-round" }
            div { class: "lrow-text",
                span { class: "t-strong l1", "{artist.name}" }
                span { class: "t-caption c-muted l1", "{caption}" }
            }
        }
    }
}

/// Bloco colorido com a capa inclinada no canto (estilo "Navegar").
#[component]
fn BrowseTile(playlist: Playlist) -> Element {
    let base = playlist.color.clone().unwrap_or_else(|| "#2b3a32".into());
    let background = mix(&base, "#ffffff", 0.08);
    let p = playlist.clone();
    rsx! {
        div { class: "btile press", style: "background:{background}", onclick: move |_| open_playlist(&p),
            span { class: "t-subtitle l2", "{playlist.name}" }
            div { class: "btile-art",
                PlaylistCover { playlist: playlist.clone(), size: 70.0, radius: 6.0 }
            }
        }
    }
}
