//! Tela de lista de músicas (playlist, curtidas) com cabeçalho que encolhe ao rolar.

use dioxus::prelude::*;

use crate::api::{Track, TrackStatus};
use crate::format::mix;
use crate::player::{self, use_active_id, use_is_playing, PlaySource, UI};
use crate::settings;
use crate::theme::{BG, MINI_PLAYER_HEIGHT, TAB_BAR_HEIGHT, TEXT_MUTED};
use crate::ui::kit::*;
use crate::ui::rows::TrackRow;
use crate::ui::Shared;
use crate::uistate::open_track_actions;

/// Espaço que o conteúdo das abas precisa deixar livre embaixo (mini player + abas).
pub fn bottom_space(has_active: bool) -> f64 {
    TAB_BAR_HEIGHT + if has_active { MINI_PLAYER_HEIGHT } else { 0.0 } + 16.0
}

#[component]
pub fn Collection(
    source: PlaySource,
    #[props(into)] title: String,
    color: Option<String>,
    cover: Element,
    meta: Option<Element>,
    actions: Option<Element>,
    top_right: Option<Element>,
    tracks: Shared<Vec<Track>>,
    empty: Option<Element>,
    /// capa redonda (artista)
    #[props(default)]
    round: bool,
    /// título acima das faixas (ex.: "Populares")
    #[props(into)]
    heading: Option<String>,
    /// faixas numeradas 1, 2, 3…
    #[props(default)]
    numbered: bool,
    /// o que vem depois das faixas (seções do artista)
    footer: Option<Element>,
) -> Element {
    let accent = settings::accent();
    let base = color.unwrap_or_else(|| accent.deep.to_string());
    let active_id = use_active_id();
    let playing = use_is_playing();
    let current_source = use_memo(|| UI.read().source.clone());
    let shuffle = use_memo(|| UI.read().shuffle);
    let active_id = active_id();
    let playing = playing();
    let from_here = active_id.is_some()
        && current_source().is_some_and(|s| s.kind == source.kind && s.id == source.id);
    let playable = tracks.iter().filter(|t| t.status != TrackStatus::Unavailable).count();

    let hero = format!(
        "background:linear-gradient(to bottom, {} 0%, {} 60%, {BG} 100%)",
        mix(&base, BG, 0.05),
        mix(&base, BG, 0.55)
    );
    let top_bg = mix(&base, BG, 0.45);
    let pad = bottom_space(active_id.is_some());

    let play_source = source.clone();
    let play_tracks = tracks.clone();
    let on_play = move |_: MouseEvent| {
        if from_here {
            player::toggle();
        } else if shuffle() {
            player::play_shuffled(&play_tracks, play_source.clone());
        } else {
            player::play_tracks(&play_tracks, 0, play_source.clone(), Some(false));
        }
    };

    rsx! {
        div { class: "coll", style: "position:absolute;inset:0;display:flex;flex-direction:column",
            div { class: "scroll", style: "padding-bottom:{pad}px",
                div { class: "hero", style: "{hero}",
                    div { class: if round { "cover-shadow round" } else { "cover-shadow" }, {cover} }
                }
                div { class: "info",
                    span { class: "t-display l2", "{title}" }
                    {meta}
                    div { class: "actions",
                        div { class: "actions-left", {actions} }
                        IconButton {
                            icon: "shuffle",
                            size: 24.0,
                            color: if shuffle() { "var(--accent)" } else { TEXT_MUTED },
                            label: "Aleatório",
                            onclick: move |_| {
                                let next = !UI.peek().shuffle;
                                UI.write().shuffle = next;
                            },
                        }
                        IconButton {
                            icon: pick(from_here && playing, "pause", "play"),
                            size: 24.0,
                            diameter: 56.0,
                            background: "var(--accent)",
                            color: "var(--ink)",
                            fill: "var(--ink)",
                            stroke: 0.0,
                            disabled: playable == 0,
                            label: if from_here && playing { "Pausar" } else { "Tocar" },
                            onclick: on_play,
                        }
                    }
                }
                if tracks.is_empty() {
                    {empty}
                } else if let Some(heading) = heading {
                    span { class: "t-title section-title coll-heading", "{heading}" }
                }
                for (i , track) in tracks.iter().enumerate() {
                    TrackRow {
                        key: "{track.id}",
                        track: track.clone(),
                        number: numbered.then_some(i + 1),
                        active: active_id.as_deref() == Some(track.id.as_str()),
                        playing: playing && active_id.as_deref() == Some(track.id.as_str()),
                        on_press: {
                            let list = tracks.clone();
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
                        source: source.clone(),
                    }
                }
                {footer}
            }
            div { class: "coll-topbg", style: "background:{top_bg}" }
            div { class: "coll-topbar",
                TopBar { right: top_right }
                div { class: "coll-title",
                    span { class: "t-subtitle l1", "{title}" }
                }
            }
        }
    }
}
