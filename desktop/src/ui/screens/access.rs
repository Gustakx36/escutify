use dioxus::prelude::*;

use crate::api::{self, Person};
use crate::format::{ago, bytes, capitalize, initial, plural};
use crate::nav::{self, Route};
use crate::resources::use_cached;
use crate::theme::TEXT_FAINT;
use crate::ui::kit::*;
use crate::ui::overlays::TokenReveal;
use crate::ui::sheet::Sheet;
use crate::uistate::{toast, Tone};

/// Só admin: quem tem acesso, quanto cada um ocupou no servidor, gerar/revogar acessos.
#[component]
pub fn AccessScreen() -> Element {
    let people = use_cached("admin:people".into(), api::people);
    let mut creating = use_signal(|| false);
    let list: Vec<Person> = people.data.as_deref().cloned().unwrap_or_default();
    let total: f64 = list.iter().map(|p| p.bytes).sum();
    let max = list.iter().map(|p| p.bytes).fold(1.0_f64, f64::max);
    let key = String::from("admin:people");
    rsx! {
        TopBar {
            title: "Acessos",
            right: rsx! { IconButton { icon: "user-plus", label: "Gerar acesso", onclick: move |_| creating.set(true) } },
        }
        div { class: "scroll", style: "padding-bottom:24px",
            div { class: "summary",
                div { class: "flex1",
                    span { class: "t-overline c-muted", "Espaço usado" }
                    span { class: "t-display", "{bytes(total)}" }
                }
                Button { title: "Gerar acesso", icon: "user-plus", compact: true, onclick: move |_| creating.set(true) }
            }
            for person in list {
                PersonRow { key: "{person.name}", max, person: person.clone() }
            }
        }
        if creating() {
            Sheet {
                on_close: move |_| {
                    creating.set(false);
                    crate::resources::load(&key, true);
                },
                CreateAccess {
                    on_done: move |_| {
                        creating.set(false);
                        crate::resources::load("admin:people", true);
                    },
                }
            }
        }
    }
}

#[component]
fn PersonRow(person: Person, max: f64) -> Element {
    let admin = person.role == "admin";
    let summary = format!(
        "{} · {} · {}",
        bytes(person.bytes),
        plural(person.files, "música", "músicas"),
        plural(person.playlists, "playlist", "playlists")
    );
    let name = person.name.clone();
    rsx! {
        div { class: "prow press ps98 hov", onclick: move |_| nav::push(Route::Person(name.clone())),
            div {
                class: "avatar",
                style: if admin { "width:46px;height:46px" } else { "width:46px;height:46px;background:var(--surface-high);color:var(--text)" },
                span { class: "t-subtitle", "{initial(&person.name, '?')}" }
            }
            div { class: "flex1",
                div { class: "line6",
                    span { class: "t-strong l1", "{capitalize(&person.name)}" }
                    if admin {
                        Icon { name: "shield-check", size: 15.0, color: "var(--accent)" }
                    }
                }
                span { class: "t-caption c-muted l1", "{summary}" }
                div { class: "pbar",
                    div { class: "pbar-fill", style: "width:{person.bytes / max * 100.0}%" }
                }
            }
            div { class: "pright",
                span { class: "t-caption c-faint", "{ago(person.last_used_at)}" }
                Icon { name: "chevron-right", size: 18.0, color: TEXT_FAINT }
            }
        }
    }
}

/// Gera um token e mostra uma única vez (o servidor só guarda o hash).
#[component]
fn CreateAccess(on_done: EventHandler<()>) -> Element {
    let mut name = use_signal(String::new);
    let mut loading = use_signal(|| false);
    let mut created = use_signal(|| None::<(String, String)>);
    let mut create = move || {
        let n = name.peek().trim().to_string();
        if n.is_empty() || *loading.peek() {
            return;
        }
        loading.set(true);
        spawn(async move {
            match api::create_access(n).await {
                Ok(result) => created.set(Some((result.name, result.token))),
                Err(err) => toast(err.message, Tone::Error),
            }
            loading.set(false);
        });
    };
    if let Some((person, token)) = created() {
        return rsx! {
            div { class: "sbody",
                TokenReveal { name: person, token, on_done: move |_| on_done.call(()) }
            }
        };
    }
    rsx! {
        div { class: "sbody",
            span { class: "t-title", "Gerar acesso" }
            input {
                id: "access-name",
                class: "input",
                value: "{name}",
                placeholder: "Nome da pessoa",
                maxlength: "40",
                oninput: move |e: FormEvent| name.set(e.value()),
                onkeydown: move |e: KeyboardEvent| {
                    if e.key() == Key::Enter {
                        create();
                    }
                },
                onmounted: move |_| crate::bridge::focus("access-name", false),
            }
            Button { title: "Gerar", loading: loading(), disabled: name().trim().is_empty(), onclick: move |_| create() }
        }
    }
}
