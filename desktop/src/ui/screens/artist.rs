use std::cell::Cell;
use std::rc::Rc;

use dioxus::prelude::*;

use crate::api::{self, ArtistDetail, ArtistRelease, ArtistSummary};
use crate::live::seed_tracks;
use crate::nav::{self, ArtistParams, Route};
use crate::player::{PlaySource, SourceKind};
use crate::resources::{self, invalidate, use_cached, use_derived, use_on_data};
use crate::theme::TEXT_MUTED;
use crate::ui::collection::Collection;
use crate::ui::kit::*;
use crate::ui::overlays::open_url;
use crate::uistate::{toast, Tone};

/// Seguir / Seguindo: o artista fica fixo na aba Artistas da biblioteca.
#[component]
fn FollowButton(artist: ArtistDetail) -> Element {
    let mut busy = use_signal(|| false);
    let followed = artist.followed;
    let key = format!("artist:{}", artist.id);
    let toggle = move |_| {
        if busy() {
            return;
        }
        busy.set(true);
        let (key, artist) = (key.clone(), artist.clone());
        // muda na hora; volta se o servidor recusar
        resources::set(&key, ArtistDetail { followed: !followed, ..artist.clone() });
        spawn(async move {
            match api::follow_artist(artist.id.clone(), !followed).await {
                Ok(_) => {
                    invalidate(&["artists"]);
                    toast(if followed { "Você deixou de seguir" } else { "Seguindo: está na sua biblioteca" }, Tone::Success);
                }
                Err(err) => {
                    resources::set(&key, artist);
                    let message = if err.status == 404 && err.code == "http" { "Atualize o servidor para seguir artistas.".into() } else { err.message };
                    toast(message, Tone::Error);
                }
            }
            busy.set(false);
        });
    };
    rsx! {
        div {
            class: if followed { "follow on press" } else { "follow press" },
            style: if busy() { "opacity:.6" } else { "" },
            title: if followed { "Deixar de seguir" } else { "Seguir artista" },
            onclick: toggle,
            span { class: "t-label", if followed { "Seguindo" } else { "Seguir" } }
        }
    }
}

pub fn open_artist(artist: &ArtistSummary) {
    nav::open_artist(ArtistParams { id: Some(artist.id.clone()), name: artist.name.clone(), image: artist.image.clone() });
}

/// Artista do YouTube Music: populares, álbuns, singles, parecidos e "Sobre". Cada página
/// é uma ida ao YouTube Music: só carrega quando a pessoa abre e fica na memória até
/// fechar o app (voltar para ela não busca de novo).
#[component]
pub fn ArtistScreen(params: ArtistParams) -> Element {
    match params.id.clone() {
        Some(id) => rsx! { ArtistPage { id, name: params.name.clone(), image: params.image.clone() } },
        None => rsx! { ResolveArtist { params } },
    }
}

/// Faixa sem o id do artista (importada do Spotify): acha pelo nome antes de abrir.
#[component]
fn ResolveArtist(params: ArtistParams) -> Element {
    let name = params.name.clone();
    let found = use_cached(format!("artist-name:{}", name.to_lowercase()), move || api::resolve_artist(name.clone()));
    let warned = use_hook(|| Rc::new(Cell::new(false)));

    if let Some(artist) = found.data.clone() {
        return rsx! { ArtistPage { key: "{artist.id}", id: artist.id.clone(), name: artist.name.clone(), image: artist.image.clone() } };
    }
    let error = found.error.clone();
    if error.as_ref().is_some_and(|e| e.status == 404) && !warned.replace(true) {
        let route = Route::Artist(params.clone());
        spawn_forever(async move {
            toast("Artista não encontrado", Tone::Info);
            nav::dismiss(&route);
        });
    }
    rsx! {
        TopBar { title: params.name.clone() }
        div { class: "centerfill",
            match error.filter(|e| e.status != 404) {
                Some(error) => rsx! {
                    EmptyState { icon: "mic-vocal", title: "Não deu para abrir", message: error.message, action: "Tentar de novo", on_action: move |_| found.refresh() }
                },
                None => rsx! { Spinner { large: true } },
            }
        }
    }
}

#[component]
fn ArtistPage(id: String, name: String, image: Option<String>) -> Element {
    let fetch_id = id.clone();
    let artist = use_cached(format!("artist:{id}"), move || api::catalog_artist(fetch_id.clone()));
    use_on_data(&artist.data, |d: &ArtistDetail| seed_tracks(&d.top_tracks, false));
    let tracks = use_derived(&artist.data, |d: &ArtistDetail| d.top_tracks.clone());

    let (Some(data), Some(tracks)) = (artist.data.clone(), tracks) else {
        let error = artist.error.clone();
        return rsx! {
            TopBar { title: name.clone() }
            div { class: "centerfill",
                if let Some(error) = error {
                    EmptyState { icon: "mic-vocal", title: "Não deu para abrir", message: error.message, action: "Tentar de novo", on_action: move |_| artist.refresh() }
                } else {
                    Spinner { large: true }
                }
            }
        };
    };

    let title = if data.name.is_empty() { name.clone() } else { data.name.clone() };
    let audience = data
        .monthly_listeners
        .as_ref()
        .map(|m| format!("{m} ouvintes mensais"))
        .or_else(|| data.subscribers.as_ref().map(|s| format!("{s} inscritos")));
    let url = data.url.clone().filter(|u| !u.is_empty());
    let songs = data.songs_playlist_id.clone().filter(|s| !s.is_empty());
    let about = data.description.clone().map(|d| d.trim().to_string()).filter(|d| !d.is_empty());
    let all_title = title.clone();

    rsx! {
        Collection {
            source: PlaySource::new(SourceKind::Search, Some(&format!("artist:{id}")), title.clone()),
            title: title.clone(),
            color: data.color.clone(),
            round: true,
            cover: rsx! {
                Artwork {
                    uri: data.image.clone().or(image.clone()),
                    size: 232.0,
                    radius: 999.0,
                    color: data.color.clone(),
                    css: "var(--cover)",
                    placeholder: "user-round",
                }
            },
            tracks: tracks.clone(),
            heading: "Populares",
            numbered: true,
            meta: rsx! {
                if let Some(audience) = audience {
                    span { class: "t-caption c-muted", "{audience}" }
                }
            },
            actions: rsx! {
                FollowButton { artist: data.as_ref().clone() }
                if let Some(url) = url {
                    IconButton { icon: "external-link", color: TEXT_MUTED, label: "Abrir no YouTube Music", onclick: move |_| open_url(url.clone()) }
                }
            },
            footer: rsx! {
                if let Some(songs) = songs {
                    div { class: "artist-all",
                        Button {
                            title: "Ver todas as músicas",
                            variant: "secondary",
                            compact: true,
                            onclick: move |_| nav::push(Route::CatalogPlaylist { id: songs.clone(), name: Some(all_title.clone()), image: None }),
                        }
                    }
                }
                ReleaseShelf { title: "Álbuns", items: data.albums.clone() }
                ReleaseShelf { title: "Singles", items: data.singles.clone() }
                if !data.related.is_empty() {
                    div { class: "section",
                        span { class: "t-title section-title", "Fãs também curtem" }
                        div { class: "hscroll",
                            for a in data.related.iter().cloned() {
                                ArtistCard { key: "{a.id}", artist: a.clone() }
                            }
                        }
                    }
                }
                if let Some(about) = about {
                    About { key: "{id}", id: id.clone(), text: about }
                }
            },
        }
    }
}

/// Carrossel de álbuns ou singles (some se a lista vier vazia).
#[component]
fn ReleaseShelf(title: &'static str, items: Vec<ArtistRelease>) -> Element {
    if items.is_empty() {
        return rsx! {};
    }
    rsx! {
        div { class: "section",
            span { class: "t-title section-title", "{title}" }
            div { class: "hscroll",
                for r in items {
                    ReleaseCard { key: "{r.id}", release: r.clone() }
                }
            }
        }
    }
}

/// Capa quadrada + "2026 · Álbum"; abre na tela de playlist do catálogo (tocar, baixar).
#[component]
fn ReleaseCard(release: ArtistRelease) -> Element {
    let kind = match release.kind.as_str() {
        "single" => "Single",
        "ep" => "EP",
        _ => "Álbum",
    };
    let caption = match release.year.as_deref().filter(|y| !y.is_empty()) {
        Some(year) => format!("{year} · {kind}"),
        None => kind.to_string(),
    };
    let r = release.clone();
    rsx! {
        div {
            class: "pcard press",
            style: "width:148px",
            onclick: move |_| nav::push(Route::CatalogPlaylist { id: r.id.clone(), name: Some(r.name.clone()), image: r.image.clone() }),
            Artwork { uri: release.image.clone().or(release.image_small.clone()), size: 148.0, radius: 10.0 }
            span { class: "t-label l1 card-title", "{release.name}" }
            div { class: "line5",
                if release.explicit {
                    ExplicitTag {}
                }
                span { class: "t-caption c-muted l1 shrink", "{caption}" }
            }
        }
    }
}

/// "Fãs também curtem": foto redonda (as capas são quadradas).
#[component]
fn ArtistCard(artist: ArtistSummary) -> Element {
    let caption = artist.subscribers.as_ref().map(|s| format!("{s} inscritos")).unwrap_or_else(|| "Artista".into());
    let a = artist.clone();
    rsx! {
        div { class: "pcard press", style: "width:148px", onclick: move |_| open_artist(&a),
            Artwork { uri: artist.image.clone().or(artist.image_small.clone()), size: 148.0, radius: 999.0, placeholder: "user-round" }
            span { class: "t-label l1 card-title", "{artist.name}" }
            span { class: "t-caption c-muted l1", "{caption}" }
        }
    }
}

/// Descrição em 3 linhas; "mais" só aparece se o texto passar delas.
#[component]
fn About(id: String, text: String) -> Element {
    let mut open = use_signal(|| false);
    let mut overflows = use_signal(|| false);
    let element = format!("about-{id}");
    let measure = element.clone();
    rsx! {
        div { class: "section",
            span { class: "t-title section-title", "Sobre" }
            div { class: "bio",
                span {
                    id: "{element}",
                    class: if open() { "t-body c-muted bio-text" } else { "t-body c-muted bio-text clamp" },
                    onmounted: move |_| {
                        let measure = measure.clone();
                        spawn(async move {
                            let script = format!(
                                "const el = document.getElementById({}); return !!el && el.scrollHeight > el.clientHeight + 2;",
                                serde_json::Value::String(measure)
                            );
                            if let Ok(more) = document::eval(&script).join::<bool>().await {
                                overflows.set(more);
                            }
                        });
                    },
                    "{text}"
                }
                if overflows() {
                    span { class: "t-label bio-more press", onclick: move |_| open.toggle(), if open() { "menos" } else { "mais" } }
                }
            }
        }
    }
}
