use dioxus::prelude::*;

use crate::api::{self, CatalogPlaylistDetail, Track, TrackStatus};
use crate::format::{plural, total};
use crate::live::{nudge_live, seed_tracks, use_filtered_ids};
use crate::nav::{self, PlaylistParams, Route};
use crate::player::{PlaySource, SourceKind};
use crate::resources::{self, invalidate, use_cached, use_derived, use_on_data};
use crate::theme::TEXT_MUTED;
use crate::ui::collection::Collection;
use crate::ui::kit::*;
use crate::ui::overlays::with_name_conflict;
use crate::ui::Shared;
use crate::uistate::{toast, Tone};

/// Playlist do YouTube Music achada na busca, ainda NÃO salva: mostra as músicas (as que
/// já estão no servidor aparecem normais), dá para tocar, salvar uma cópia na biblioteca
/// ou só baixar as músicas no servidor.
#[component]
pub fn CatalogPlaylistScreen(id: String, name: Option<String>, image: Option<String>) -> Element {
    let key = format!("catalog-playlist:{id}");
    let fetch_id = id.clone();
    let detail = use_cached(key.clone(), move || api::catalog_playlist(fetch_id.clone()));
    use_on_data(&detail.data, |d: &CatalogPlaylistDetail| seed_tracks(&d.tracks, false));
    let tracks = use_derived(&detail.data, |d: &CatalogPlaylistDetail| d.tracks.clone());
    let mut saving = use_signal(|| false);

    let (Some(data), Some(tracks)) = (detail.data.clone(), tracks) else {
        let error = detail.error.clone();
        return rsx! {
            div { class: "centerfill",
                if let Some(error) = error {
                    EmptyState { icon: "music", title: "Não deu para abrir", message: error.message, action: "Tentar de novo", on_action: move |_| detail.refresh() }
                } else {
                    Spinner { large: true }
                }
            }
        };
    };

    let title = if data.name.is_empty() { name.clone().unwrap_or_else(|| "Playlist".into()) } else { data.name.clone() };
    let meta = format!(
        "{}{} · {}",
        if data.owner.is_empty() { String::new() } else { format!("{} · ", data.owner) },
        plural(data.track_count, "música", "músicas"),
        total(data.duration_ms)
    );
    let saved_id = data.saved_id.clone();

    let save = {
        let (data, key) = (data.clone(), key.clone());
        move |_: MouseEvent| {
            if let Some(saved) = data.saved_id.clone() {
                nav::push(Route::Playlist(PlaylistParams { id: saved, name: Some(data.name.clone()), color: None, image: None }));
                return;
            }
            saving.set(true);
            let (data, key) = (data.clone(), key.clone());
            spawn_forever(async move {
                let url = data.url.clone();
                match with_name_conflict(|choice| api::import_playlist(url.clone(), choice)).await {
                    Ok(Some(saved)) => {
                        let mut next = (*data).clone();
                        next.saved_id = Some(saved.base.id.clone());
                        resources::set(&key, next);
                        invalidate(&["home", "playlists", "library:"]);
                        toast(format!("“{}” salva na biblioteca", saved.base.name), Tone::Success);
                    }
                    Ok(None) => {}
                    Err(err) => toast(err.message, Tone::Error),
                }
                saving.set(false);
            });
        }
    };
    let download = {
        let id = id.clone();
        move |_: MouseEvent| {
            let id = id.clone();
            spawn_forever(async move {
                match api::catalog_playlist_download(id).await {
                    Ok(r) => {
                        nudge_live();
                        toast(
                            if r.queued > 0 { format!("{} na fila do servidor", plural(r.queued, "música entrou", "músicas entraram")) } else { "Tudo já está salvo".into() },
                            Tone::Success,
                        );
                    }
                    Err(err) => toast(err.message, Tone::Error),
                }
            });
        }
    };
    let tracks_key = std::rc::Rc::as_ptr(&tracks.0) as usize;

    rsx! {
        Collection {
            source: PlaySource::new(SourceKind::Search, Some(&format!("ytm:{id}")), title.clone()),
            title: title.clone(),
            color: data.color.clone(),
            cover: rsx! { Artwork { uri: data.image.clone().or(image.clone()), size: 232.0, radius: 10.0, color: data.color.clone(), css: "var(--cover)" } },
            tracks: tracks.clone(),
            meta: rsx! { span { class: "t-caption c-muted", "{meta}" } },
            actions: rsx! {
                Button {
                    title: if saved_id.is_some() { "Na biblioteca" } else { "Salvar" },
                    icon: pick(saved_id.is_some(), "check", "plus"),
                    variant: pick(saved_id.is_some(), "secondary", "ghost"),
                    compact: true,
                    loading: saving(),
                    style: "margin-left:8px;margin-right:4px",
                    onclick: save,
                }
                ServerButton { key: "{tracks_key}", tracks: tracks.clone(), onclick: download }
            },
        }
    }
}

/// ☁ baixar no servidor: na cor de destaque quando todas as que dá para salvar já estão lá.
#[component]
fn ServerButton(tracks: Shared<Vec<Track>>, onclick: EventHandler<MouseEvent>) -> Element {
    let pairs: Vec<(String, TrackStatus)> = use_hook(|| tracks.iter().map(|t| (t.id.clone(), t.status)).collect());
    let cached = use_filtered_ids(pairs.clone(), |s| s == TrackStatus::Cached);
    let available = use_filtered_ids(pairs, |s| s != TrackStatus::Unavailable);
    let complete = !available().is_empty() && cached() == available();
    rsx! {
        IconButton {
            icon: "cloud-download",
            color: if complete { "var(--accent)" } else { TEXT_MUTED },
            label: if complete { "Tudo salvo no servidor" } else { "Baixar no servidor" },
            onclick: move |e| onclick.call(e),
        }
    }
}
