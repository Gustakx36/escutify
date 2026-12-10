use dioxus::prelude::*;

use crate::api::TrackStatus;
use crate::format::mix;
use crate::live::nudge_live;
use crate::nav::{self, Route};
use crate::offline::use_offline_cover;
use crate::player::{self, QueueItem, Repeat, PLAYBACK, PROGRESS, QUEUE, UI};
use crate::settings::SETTINGS;
use crate::theme::{BG, TEXT, TEXT_MUTED, WARNING};
use crate::ui::kit::*;
use crate::ui::rows::{ArtistName, LikeButton, SeekBar, SourceChip, VolumeControl};
use crate::uistate::open_track_actions;

#[component]
pub fn NowPlayingScreen() -> Element {
    let current = use_memo(|| QUEUE.read().current().cloned());
    // só fecha se a faixa sumir depois de ter aparecido
    let mut had_track = use_signal(|| false);
    use_effect(move || {
        if current().is_some() {
            had_track.set(true);
            return;
        }
        // A fila acabou: fecha — mas só se esta tela estiver visível. Por baixo da tela de
        // versões, a prévia troca a fila por um instante; fechar daqui tiraria esta tela.
        if *had_track.peek() && nav::is_top_root(&Route::NowPlaying) && !player::is_previewing() && !player::is_restoring() {
            nav::back();
        }
    });
    let Some(item) = current() else { return rsx! {} };
    rsx! {
        Player { key: "{item.uid}", item: item.clone() }
    }
}

#[component]
fn Player(item: QueueItem) -> Element {
    let local_cover = use_offline_cover(&item.track.id);
    let deep = SETTINGS.read().accent().deep;
    let track = item.track.clone();
    let playback = PLAYBACK();
    let progress = PROGRESS();
    let ui = UI();
    let playing = playback.playing();
    let loading = playback.buffering();
    let base = track.color.clone().unwrap_or_else(|| deep.to_string());
    let background = format!(
        "background:linear-gradient(to bottom, {} 0%, {} 55%, {BG} 100%)",
        mix(&base, BG, 0.05),
        mix(&base, BG, 0.6)
    );
    {
        let status = track.status;
        use_hook(move || {
            if status != TrackStatus::Cached {
                nudge_live();
            }
        });
    }
    let source_name = ui.source.as_ref().map(|s| s.name.clone()).unwrap_or_else(|| "Escutify".into());
    let uncertain = track.matched.as_ref().is_some_and(|m| !m.confident);
    let duration = if progress.duration > 0.0 { progress.duration } else { track.duration_ms.unwrap_or(0.0) / 1000.0 };
    let (t_more, s_more, t_version) = (track.clone(), item.source.clone(), track.clone());
    rsx! {
        div { class: "np", style: "{background}",
            div { class: "np-top",
                IconButton { icon: "chevron-down", size: 28.0, label: "Fechar", onclick: move |_| nav::back() }
                div { class: "np-top-center",
                    span { class: "t-overline c-muted", "Tocando de" }
                    span { class: "t-label l1", "{source_name}" }
                }
                IconButton { icon: "ellipsis-vertical", label: "Mais", onclick: move |_| open_track_actions(t_more.clone(), s_more.clone()) }
            }
            div { class: "np-art",
                // capa "respira": encolhe um pouco quando pausa
                div { class: if playing || loading { "np-art-shadow" } else { "np-art-shadow paused" },
                    Artwork {
                        uri: local_cover.or(track.image_large.clone()).or(track.image.clone()),
                        size: 360.0,
                        radius: 16.0,
                        color: track.color.clone(),
                        css: "min(calc(100vw - 48px), calc(100vh - 430px), 560px)",
                    }
                }
            }
            div { class: "np-body",
                div { class: "row", style: "gap:8px",
                    div { class: "flex1",
                        span { class: "t-display np-title l1", "{track.title}" }
                        span { class: "t-subtitle c-muted l1",
                            ArtistName { track: track.clone() }
                        }
                    }
                    LikeButton { track: track.clone(), size: 27.0 }
                }
                SourceChip { track: track.clone() }
                SeekBar { position: progress.position, duration, buffered: progress.buffered, on_seek: move |s: f64| player::seek(s) }
                div { class: "controls",
                    IconButton {
                        icon: "shuffle",
                        color: if ui.shuffle { "var(--accent)" } else { TEXT },
                        label: "Aleatório",
                        onclick: move |_| player::toggle_shuffle(),
                    }
                    IconButton { icon: "skip-back", size: 30.0, fill: TEXT, label: "Anterior", onclick: move |_| player::smart_previous() }
                    div { class: "play-wrap",
                        if loading {
                            div { class: "play-loading", Spinner { large: true } }
                        } else {
                            IconButton {
                                icon: pick(playing, "pause", "play"),
                                size: 30.0,
                                diameter: 72.0,
                                background: TEXT,
                                color: BG,
                                fill: BG,
                                stroke: 0.0,
                                label: if playing { "Pausar" } else { "Tocar" },
                                onclick: move |_| player::toggle(),
                            }
                        }
                    }
                    IconButton { icon: "skip-forward", size: 30.0, fill: TEXT, label: "Próxima", onclick: move |_| player::skip_next() }
                    IconButton {
                        icon: pick(ui.repeat == Repeat::Track, "repeat-1", "repeat"),
                        color: if ui.repeat != Repeat::Off { "var(--accent)" } else { TEXT },
                        label: "Repetir",
                        onclick: move |_| player::cycle_repeat(),
                    }
                }
                div { class: "np-bottom",
                    IconButton {
                        icon: "disc-3",
                        size: 21.0,
                        color: if uncertain { WARNING } else { TEXT_MUTED },
                        label: "Escolher versão",
                        onclick: move |_| nav::push(Route::ChooseVersion(Box::new(t_version.clone()))),
                    }
                    VolumeControl {}
                    IconButton { icon: "list-music", size: 21.0, color: TEXT_MUTED, label: "Fila", onclick: move |_| nav::push(Route::Queue) }
                }
            }
        }
    }
}
