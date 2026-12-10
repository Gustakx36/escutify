use dioxus::prelude::*;

use crate::api::{self, AdminQueue, AdminQueueItem};
use crate::format::{bytes, capitalize, plural};
use crate::resources::{self, use_cached};
use crate::rt;
use crate::ui::kit::*;
use crate::uistate::{alert, toast, ButtonStyle, Tone};

const KEY: &str = "admin:queue";
// tempo real, como o /api/live: rápido com download rolando, devagar parado
const BUSY_MS: u64 = 1500;
const IDLE_MS: u64 = 5000;

/// Só admin: a fila de "salvar tudo no servidor" de todo mundo, ao vivo.
#[component]
pub fn DownloadQueueScreen() -> Element {
    let queue = use_cached(KEY.into(), api::admin_queue);
    let removing = use_signal(|| None::<String>);

    use_hook(|| {
        spawn(async {
            loop {
                let active = resources::get::<AdminQueue>(KEY).is_some_and(|q| q.queued > 0 || q.downloading > 0);
                rt::sleep(if active { BUSY_MS } else { IDLE_MS }).await;
                resources::load(KEY, true);
            }
        })
    });

    let data = queue.data.clone();
    let error = if data.is_none() { queue.error.clone() } else { None };
    let queued = data.as_ref().map(|q| q.queued).unwrap_or(0);
    let clear = move |_| {
        spawn_forever(async move {
            let choice = alert(
                format!("Tirar {} da fila?", plural(queued, "música", "músicas")),
                None,
                &[("Cancelar", ButtonStyle::Cancel), ("Esvaziar", ButtonStyle::Destructive)],
            )
            .await;
            if choice != Some(1) {
                return;
            }
            match api::clear_queue().await {
                Ok(r) => {
                    toast(format!("{} da fila", plural(r.removed, "música removida", "músicas removidas")), Tone::Success);
                    resources::load(KEY, true);
                }
                Err(err) => toast(err.message, Tone::Error),
            }
        });
    };

    let current = removing();
    let items: Vec<(AdminQueueItem, bool)> = data
        .as_ref()
        .map(|q| q.items.iter().map(|i| (i.clone(), current.as_deref() == Some(i.id.as_str()))).collect())
        .unwrap_or_default();
    let stat = |f: fn(&AdminQueue) -> String| data.as_ref().map(|q| f(q)).unwrap_or_else(|| "…".into());

    rsx! {
        TopBar { title: "Fila de downloads" }
        div { class: "scroll", style: "padding-bottom:24px",
            div { class: "stats",
                Stat { value: stat(|q| q.queued.to_string()), label: "na fila" }
                Stat { value: stat(|q| q.downloading.to_string()), label: "baixando agora" }
                Stat {
                    value: stat(|q| q.saved_total.to_string()),
                    label: data.as_ref().map(|q| format!("salvas · {}", bytes(q.saved_bytes))).unwrap_or_else(|| "salvas".into()),
                }
            }
            if let Some(error) = error {
                span { class: "t-body c-danger dq-note", "{error.message}" }
            }
            if data.is_some() && items.is_empty() {
                span { class: "t-caption c-muted dq-note", "Nada na fila agora." }
            }
            if !items.is_empty() {
                div { class: "dq-head",
                    span { class: "t-overline c-muted", "Na fila" }
                    Button { title: "Esvaziar fila", variant: "ghost", compact: true, class: "dq-clear", onclick: clear }
                }
            }
            for (item , busy) in items {
                QueueItemRow { key: "{item.id}", item: item.clone(), busy, removing }
            }
        }
    }
}

#[component]
fn Stat(value: String, #[props(into)] label: String) -> Element {
    rsx! {
        div { class: "stat",
            span { class: "dq-num", "{value}" }
            span { class: "t-caption c-muted", "{label}" }
        }
    }
}

#[component]
fn QueueItemRow(item: AdminQueueItem, busy: bool, removing: Signal<Option<String>>) -> Element {
    let subtitle = match &item.owner {
        Some(owner) => format!("{} · {}", item.artist, capitalize(owner)),
        None => item.artist.clone(),
    };
    let id = item.id.clone();
    rsx! {
        div { class: "dq-row hov",
            Artwork { uri: item.image.clone(), size: 44.0, radius: 6.0 }
            div { class: "trow-text",
                span { class: "t-strong l1", "{item.title}" }
                span { class: "t-caption c-muted l1", "{subtitle}" }
            }
            if item.downloading {
                // ainda sem %: o anel gira
                div { class: if item.progress.is_none() { "dq-ring spin" } else { "dq-ring" },
                    ProgressRing { size: 22.0, progress: item.progress, track: "rgba(var(--accent-rgb),0.22)", stroke: 2.5 }
                }
            }
            IconButton {
                icon: "x",
                size: 20.0,
                disabled: busy,
                label: format!("Tirar “{}” da fila", item.title),
                onclick: move |_| remove(id.clone(), removing),
            }
        }
    }
}

fn remove(id: String, mut removing: Signal<Option<String>>) {
    removing.set(Some(id.clone()));
    spawn(async move {
        match api::remove_from_queue(id.clone()).await {
            Ok(_) => {
                if let Some(q) = resources::get::<AdminQueue>(KEY) {
                    let mut next = (*q).clone();
                    next.items.retain(|i| i.id != id);
                    next.queued -= 1;
                    resources::set(KEY, next);
                }
            }
            Err(err) => toast(err.message, Tone::Error),
        }
        removing.set(None);
    });
}
