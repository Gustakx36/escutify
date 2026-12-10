use dioxus::prelude::*;

use crate::api::{self, Home, Playlist, Track};
use crate::format::{capitalize, greeting};
use crate::live::{seed_playlists, seed_tracks};
use crate::nav::{self, PlaylistParams, Route};
use crate::player::{self, use_has_active, PlaySource, SourceKind};
use crate::resources::{use_cached, use_on_data};
use crate::settings::SETTINGS;
use crate::ui::collection::bottom_space;
use crate::ui::kit::*;
use crate::ui::overlays::UpdateBanner;
use crate::ui::rows::{PlaylistCard, PlaylistTile};
use crate::uistate::ADD_MENU;

fn open_playlist(p: &Playlist) {
    nav::push(Route::Playlist(PlaylistParams { id: p.id.clone(), name: Some(p.name.clone()), color: p.color.clone(), image: p.image.clone() }));
}

#[component]
pub fn HomeScreen() -> Element {
    let user = SETTINGS.read().user.clone();
    let has_active = use_has_active();
    let home = use_cached("home".into(), api::home);
    use_on_data(&home.data, |d: &Home| {
        seed_tracks(&d.recent_tracks, false);
        seed_playlists(&d.playlists);
    });
    let data = home.data.clone();
    let name = capitalize(data.as_ref().map(|d| d.user.as_str()).filter(|u| !u.is_empty()).unwrap_or(&user));

    // atalhos: tocadas recentemente primeiro, depois o resto da biblioteca
    let shortcuts: Vec<Playlist> = match &data {
        Some(d) => d
            .recent_playlists
            .iter()
            .chain(d.playlists.iter().filter(|p| !d.recent_playlists.iter().any(|r| r.id == p.id)))
            .take(4)
            .cloned()
            .collect(),
        None => vec![],
    };
    let greet = format!("{}{}", greeting(), if name.is_empty() { "" } else { "," });
    let has_playlists = data.as_ref().is_some_and(|d| !d.playlists.is_empty());
    let empty = data.as_ref().is_some_and(|d| d.playlists.is_empty());
    let recent: Vec<Track> = data.as_ref().map(|d| d.recent_tracks.clone()).unwrap_or_default();
    let playlists: Vec<Playlist> = data.as_ref().map(|d| d.playlists.clone()).unwrap_or_default();

    rsx! {
        div {
            class: "glow-top",
            style: "height:320px;background:linear-gradient(to bottom, rgba(var(--accent-rgb),0.22), rgba(var(--accent-rgb),0.04), rgba(0,0,0,0))",
        }
        div { class: "scroll", style: "position:relative;padding-bottom:{bottom_space(has_active())}px",
            div { class: "home-header",
                Logo { size: 40.0, glow: false }
                div { class: "flex1",
                    span { class: "t-caption c-muted", "{greet}" }
                    span { class: "t-title l1", if name.is_empty() { "Escutify" } else { "{name}" } }
                }
                IconButton { icon: "plus", label: "Adicionar playlist", onclick: move |_| *ADD_MENU.write() = true }
                IconButton { icon: "settings", label: "Ajustes", onclick: move |_| nav::push(Route::Settings) }
            }

            UpdateBanner { style: "margin:0 16px 16px" }

            if empty {
                Welcome {}
            }

            if has_playlists {
                div { class: "grid",
                    PlaylistTile {
                        title: "Últimas tocadas",
                        cover: rsx! { LastPlayedCover { size: 56.0, radius: 0.0 } },
                        onclick: move |_| nav::push(Route::LastPlayed),
                    }
                    PlaylistTile {
                        title: "Músicas curtidas",
                        cover: rsx! { LikedCover { size: 56.0, radius: 0.0 } },
                        onclick: move |_| nav::push(Route::Liked),
                    }
                    for p in shortcuts {
                        PlaylistTile {
                            key: "{p.id}",
                            title: p.name.clone(),
                            cover: rsx! { PlaylistCover { playlist: p.clone(), size: 56.0, radius: 0.0 } },
                            onclick: {
                                let p = p.clone();
                                move |_| open_playlist(&p)
                            },
                        }
                    }
                }
            }

            if !recent.is_empty() {
                div { class: "section",
                    span { class: "t-title section-title", "Tocadas recentemente" }
                    div { class: "hscroll",
                        for (index , track) in recent.iter().cloned().enumerate() {
                            TrackCard {
                                key: "{track.id}",
                                track: track.clone(),
                                onclick: {
                                    let list = recent.clone();
                                    move |_| player::play_tracks(&list, index, PlaySource::new(SourceKind::Recent, None, "Tocadas recentemente"), None)
                                },
                            }
                        }
                    }
                }
            }

            if has_playlists {
                div { class: "section",
                    span { class: "t-title section-title", "Suas playlists" }
                    div { class: "hscroll",
                        for p in playlists {
                            PlaylistCard {
                                key: "{p.id}",
                                playlist: p.clone(),
                                onclick: {
                                    let p = p.clone();
                                    move |_| open_playlist(&p)
                                },
                            }
                        }
                    }
                }
            }
        }
    }
}

#[component]
fn TrackCard(track: Track, onclick: EventHandler<()>) -> Element {
    rsx! {
        div { class: "tcard press", onclick: move |_| onclick.call(()),
            Artwork { uri: track.image.clone(), size: 132.0, radius: 10.0, color: track.color.clone() }
            span { class: "t-label l1 card-title", "{track.title}" }
            div { class: "line5",
                PhoneBadge { track_id: track.id.clone(), size: 12.0 }
                span { class: "t-caption c-muted l1 shrink", "{track.artist}" }
            }
        }
    }
}

#[component]
fn Welcome() -> Element {
    rsx! {
        div {
            class: "welcome",
            style: "background:linear-gradient(135deg, rgba(var(--accent-rgb),0.18), var(--surface))",
            Logo { size: 120.0 }
            span { class: "t-display center", "Sua música, do seu servidor" }
            Button { title: "Adicionar playlist", icon: "plus", onclick: move |_| *ADD_MENU.write() = true }
        }
    }
}
