use dioxus::prelude::*;

use crate::api::{self, RadioDetail, Track};
use crate::format::{plural, total};
use crate::live::seed_tracks;
use crate::player::{PlaySource, SourceKind};
use crate::resources::{use_cached, use_derived, use_on_data};
use crate::ui::collection::Collection;
use crate::ui::kit::*;

fn radio_tracks(d: &RadioDetail) -> Vec<Track> {
    std::iter::once(d.seed.clone()).chain(d.tracks.iter().cloned()).collect()
}

/// "Rádio" da música, como o "Iniciar rádio" do YouTube Music: a própria música
/// primeiro e depois as parecidas. Toca como uma playlist (sem salvar).
#[component]
pub fn RadioScreen(track: Track) -> Element {
    let key = format!("radio:{}", track.id);
    let fetch_id = track.id.clone();
    let detail = use_cached(key, move || api::radio(fetch_id.clone()));
    use_on_data(&detail.data, |d: &RadioDetail| seed_tracks(&radio_tracks(d), false));
    let tracks = use_derived(&detail.data, radio_tracks);

    let (Some(data), Some(tracks)) = (detail.data.clone(), tracks) else {
        let error = detail.error.clone();
        return rsx! {
            div { class: "centerfill",
                if let Some(error) = error {
                    EmptyState { icon: "radio", title: "Não deu para montar o rádio", message: error.message, action: "Tentar de novo", on_action: move |_| detail.refresh() }
                } else {
                    Spinner { large: true }
                }
            }
        };
    };

    let duration: f64 = tracks.iter().map(|t| t.duration_ms.unwrap_or(0.0)).sum();
    let meta = format!("Baseado em {} · {} · {}", track.artist, plural(tracks.len() as i64, "música", "músicas"), total(duration));
    let color = data.color.clone().or(track.color.clone());
    let cover = data.image.clone().or(track.image_large.clone()).or(track.image.clone());

    rsx! {
        Collection {
            source: PlaySource::new(SourceKind::Radio, Some(&track.id), data.name.clone()),
            title: data.name.clone(),
            color: color.clone(),
            cover: rsx! {
                div { class: "radio-cover",
                    Artwork { uri: cover, size: 232.0, radius: 10.0, color: color.clone(), css: "var(--cover)" }
                    span { class: "radio-badge",
                        Icon { name: "radio", size: 18.0, color: "var(--ink)", stroke: 2.4 }
                    }
                }
            },
            tracks: tracks.clone(),
            meta: rsx! { span { class: "t-caption c-muted", "{meta}" } },
        }
    }
}
