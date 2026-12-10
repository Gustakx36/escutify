use dioxus::prelude::*;

use crate::player::{self, use_is_playing, QueueItem, QUEUE};
use crate::theme::TEXT_MUTED;
use crate::ui::kit::*;

#[component]
pub fn QueueScreen() -> Element {
    let playing = use_is_playing();
    let queue = QUEUE();
    let index = queue.index.unwrap_or(0);
    let current = queue.current().cloned();
    let upcoming: Vec<(usize, QueueItem)> = queue.items.iter().cloned().enumerate().skip(index + 1).collect();
    let source = current.as_ref().map(|c| c.source.name.clone()).unwrap_or_default();
    rsx! {
        TopBar { title: "Fila", icon: "chevron-down" }
        div { class: "scroll", style: "padding-bottom:24px",
            if let Some(current) = current {
                span { class: "t-overline c-muted qsection", "Tocando agora" }
                QueueRow { key: "{current.uid}", item: current.clone(), active: true, playing: playing() }
                if !upcoming.is_empty() {
                    span { class: "t-overline c-muted qsection", "A seguir · {source}" }
                }
            }
            for (i , item) in upcoming {
                QueueRow {
                    key: "{item.uid}",
                    item: item.clone(),
                    onclick: move |_| player::skip_to(i),
                    on_remove: move |_| player::remove(i),
                }
            }
        }
    }
}

#[component]
fn QueueRow(
    item: QueueItem,
    #[props(default)] active: bool,
    #[props(default)] playing: bool,
    onclick: Option<EventHandler<()>>,
    on_remove: Option<EventHandler<()>>,
) -> Element {
    let track = &item.track;
    rsx! {
        div {
            class: if onclick.is_some() { "qrow press ps98 hov" } else { "qrow" },
            onclick: move |_| {
                if let Some(handler) = onclick {
                    handler.call(());
                }
            },
            Artwork { uri: track.image_small.clone().or(track.image.clone()), size: 46.0, radius: 6.0, color: track.color.clone() }
            div { class: "trow-text",
                div { class: "line6",
                    if active {
                        Equalizer { playing, size: 12.0 }
                    }
                    span { class: if active { "t-strong l1 shrink c-accent" } else { "t-strong l1 shrink" }, "{track.title}" }
                }
                div { class: "line6",
                    PhoneBadge { track_id: track.id.clone(), size: 13.0 }
                    span { class: "t-caption c-muted l1 shrink", "{track.artist}" }
                }
            }
            if let Some(remove) = on_remove {
                IconButton { icon: "x", size: 18.0, color: TEXT_MUTED, label: "Tirar da fila", onclick: move |_| remove.call(()) }
            }
        }
    }
}
