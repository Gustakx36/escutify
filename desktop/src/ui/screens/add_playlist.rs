use dioxus::prelude::*;

use crate::api;
use crate::live::seed_tracks;
use crate::nav::{self, PlaylistParams};
use crate::resources::{self, invalidate};
use crate::theme::TEXT_MUTED;
use crate::ui::kit::*;
use crate::ui::overlays::with_name_conflict;
use crate::uistate::{toast, Tone};

const STEPS: [&str; 2] = ["Spotify ou YouTube Music → Compartilhar → Copiar link", "A playlist precisa ser pública"];

#[component]
pub fn AddPlaylistScreen() -> Element {
    let mut url = use_signal(String::new);
    let mut loading = use_signal(|| false);
    let mut error = use_signal(|| None::<String>);
    let mut submit = move || {
        let link = url.peek().trim().to_string();
        if link.chars().count() < 10 || *loading.peek() {
            return;
        }
        loading.set(true);
        error.set(None);
        spawn(async move {
            match with_name_conflict(|choice| api::import_playlist(link.clone(), choice)).await {
                Ok(Some(playlist)) => {
                    let base = playlist.base.clone();
                    seed_tracks(&playlist.tracks, false);
                    let existing = playlist.existing.unwrap_or(false);
                    resources::set(&format!("playlist:{}", base.id), playlist);
                    invalidate(&["home", "playlists", "library:"]);
                    toast(
                        if existing { format!("Você já tinha “{}”", base.name) } else { format!("“{}” adicionada · {} músicas", base.name, base.track_count) },
                        if existing { Tone::Info } else { Tone::Success },
                    );
                    loading.set(false);
                    // fecha o modal e abre a playlist na aba Início
                    nav::reset_to_home_playlist(PlaylistParams { id: base.id, name: Some(base.name), color: base.color, image: base.image });
                }
                Ok(None) => loading.set(false),
                Err(err) => {
                    error.set(Some(err.message));
                    loading.set(false);
                }
            }
        });
    };
    rsx! {
        TopBar { icon: "x" }
        div { class: "scroll",
            div { class: "add-content",
                Logo { size: 96.0 }
                span { class: "t-display center", "Importar playlist" }
                div { class: if error().is_some() { "field err" } else { "field" }, style: "margin-top:14px",
                    Icon { name: "link", size: 18.0, color: TEXT_MUTED }
                    input {
                        id: "add-playlist-url",
                        value: "{url}",
                        placeholder: "Link da playlist",
                        spellcheck: "false",
                        oninput: move |e: FormEvent| {
                            url.set(e.value());
                            error.set(None);
                        },
                        onkeydown: move |e: KeyboardEvent| {
                            if e.key() == Key::Enter {
                                submit();
                            }
                        },
                        onmounted: move |_| crate::bridge::focus("add-playlist-url", false),
                    }
                }
                if let Some(message) = error() {
                    span { class: "t-caption c-danger", style: "margin-top:-4px", "{message}" }
                }
                Button {
                    title: if loading() { "Lendo a playlist…" } else { "Importar" },
                    loading: loading(),
                    disabled: url().trim().chars().count() < 10,
                    style: "margin-top:4px",
                    onclick: move |_| submit(),
                }
                div { class: "steps",
                    for (i , step) in STEPS.iter().enumerate() {
                        div { key: "{i}", class: "step",
                            div { class: "step-num",
                                span { class: "t-label c-accent", "{i + 1}" }
                            }
                            span { class: "t-body c-muted flex1", "{step}" }
                        }
                    }
                }
            }
        }
    }
}
