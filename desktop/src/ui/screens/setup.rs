use dioxus::prelude::*;

use crate::api;
use crate::settings;
use crate::theme::TEXT_MUTED;
use crate::ui::kit::*;

/// Entrar: só o token (o endereço do servidor já vem no app).
#[component]
pub fn SetupScreen() -> Element {
    let mut token = use_signal(String::new);
    let mut loading = use_signal(|| false);
    let mut error = use_signal(|| None::<String>);
    let clean = api::extract_token(&token());
    let can_submit = clean.chars().count() >= 16;
    let mut submit = move || {
        let clean = api::extract_token(&token.peek());
        if clean.chars().count() < 16 || *loading.peek() {
            return;
        }
        loading.set(true);
        error.set(None);
        spawn(async move {
            match api::check(clean.clone()).await {
                Ok(info) => {
                    loading.set(false);
                    settings::connect(&clean, info.user, info.role);
                }
                Err(err) => {
                    error.set(Some(if err.code == "unauthorized" { "Token inválido.".into() } else { err.message }));
                    loading.set(false);
                }
            }
        });
    };
    rsx! {
        div { class: "setup",
            div {
                class: "glow-top",
                style: "height:420px;background:linear-gradient(to bottom, rgba(var(--accent-rgb),0.25), rgba(0,0,0,0))",
            }
            div { class: "setup-content",
                div { class: "brand",
                    Logo { size: 180.0 }
                    span { class: "t-hero center", "Escutify" }
                }
                div { class: "form",
                    div { class: if error().is_some() { "field err" } else { "field" },
                        Icon { name: "key-round", size: 18.0, color: TEXT_MUTED }
                        input {
                            id: "setup-token",
                            r#type: "password",
                            value: "{token}",
                            placeholder: "Cole seu token de acesso",
                            autocomplete: "off",
                            spellcheck: "false",
                            oninput: move |e: FormEvent| {
                                token.set(e.value());
                                error.set(None);
                            },
                            onkeydown: move |e: KeyboardEvent| {
                                if e.key() == Key::Enter {
                                    submit();
                                }
                            },
                            onmounted: move |_| crate::bridge::focus("setup-token", false),
                        }
                    }
                    if let Some(message) = error() {
                        span { class: "t-caption c-danger", "{message}" }
                    }
                    Button { title: "Entrar", loading: loading(), disabled: !can_submit, onclick: move |_| submit() }
                }
            }
        }
    }
}
