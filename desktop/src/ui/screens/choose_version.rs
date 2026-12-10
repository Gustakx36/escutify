use dioxus::prelude::*;

use crate::api::{self, Candidate, Track};
use crate::format::{duration, time};
use crate::live::seed_tracks;
use crate::nav;
use crate::player::{self, PREVIEW};
use crate::resources::invalidate;
use crate::theme::TEXT;
use crate::ui::kit::*;
use crate::uistate::{toast, Tone};

#[component]
pub fn ChooseVersionScreen(track: Track) -> Element {
    let mut candidates = use_signal(|| None::<Vec<Candidate>>);
    let mut loading = use_signal(|| false);
    let mut saving = use_signal(|| None::<String>);
    let mut link = use_signal(String::new);
    let current_id = track.matched.as_ref().map(|m| m.video_id.clone());
    let track_id = track.id.clone();

    let load = move |refresh: bool| {
        let id = track_id.clone();
        loading.set(true);
        spawn(async move {
            match api::candidates(id, refresh).await {
                Ok(list) => candidates.set(Some(list)),
                Err(err) => {
                    toast(err.message, Tone::Error);
                    if candidates.peek().is_none() {
                        candidates.set(Some(vec![]));
                    }
                }
            }
            loading.set(false);
        });
    };
    {
        let mut load = load.clone();
        use_hook(move || load(false));
    }
    // saiu da tela: para a prévia e volta a música que estava tocando
    use_drop(player::stop_preview);

    let choose = {
        let track = track.clone();
        move |video: String| {
            saving.set(Some(video.clone()));
            let track = track.clone();
            spawn_forever(async move {
                player::stop_preview();
                match api::set_match(track.id.clone(), video).await {
                    Ok(updated) => {
                        seed_tracks(std::slice::from_ref(&updated), true);
                        invalidate(&["playlist:", "liked", "home"]);
                        // se é a faixa tocando, recarrega para já ouvir a versão nova
                        if player::active().is_some_and(|a| a.track.id == track.id) {
                            player::replace_current(&updated);
                        }
                        toast("Versão trocada", Tone::Success);
                        nav::back();
                    }
                    Err(err) => toast(err.message, Tone::Error),
                }
                saving.set(None);
            });
        }
    };

    let original = track.duration_ms.unwrap_or(0.0) / 1000.0;
    let subtitle = format!("{} · {} no Spotify", track.artist, duration(track.duration_ms));
    let link_value = link().trim().to_string();
    let list = candidates();
    let (mut choose_link, mut load_again) = (choose.clone(), load.clone());

    rsx! {
        TopBar {
            title: "Escolher versão",
            right: rsx! { IconButton { icon: "refresh-cw", size: 20.0, disabled: loading(), label: "Buscar de novo", onclick: move |_| load_again(true) } },
        }
        div { class: "scroll", style: "padding-bottom:24px",
            div { class: "cv-header",
                div { class: "row", style: "gap:12px",
                    Artwork { uri: track.image_small.clone().or(track.image.clone()), size: 56.0, radius: 6.0, color: track.color.clone() }
                    div { class: "flex1 col", style: "gap:3px",
                        span { class: "t-subtitle l1", "{track.title}" }
                        span { class: "t-caption c-muted l1", "{subtitle}" }
                    }
                }
                div { class: "cv-link",
                    input {
                        class: "cv-input",
                        value: "{link}",
                        placeholder: "Ou cole um link do YouTube",
                        spellcheck: "false",
                        oninput: move |e: FormEvent| link.set(e.value()),
                    }
                    Button {
                        title: "Usar",
                        compact: true,
                        disabled: link_value.chars().count() < 11,
                        loading: saving().as_deref() == Some(link_value.as_str()),
                        onclick: move |_| choose_link(link.peek().trim().to_string()),
                    }
                }
                if loading() && list.as_ref().is_none_or(|l| l.is_empty()) {
                    div { class: "row", style: "justify-content:center;margin-top:20px;color:var(--accent)", Spinner {} }
                }
            }
            for item in list.unwrap_or_default() {
                CandidateRow {
                    key: "{item.video_id}",
                    selected: Some(&item.video_id) == current_id.as_ref(),
                    saving: saving().as_deref() == Some(item.video_id.as_str()),
                    original,
                    candidate: item.clone(),
                    on_choose: {
                        let mut choose = choose.clone();
                        move |video: String| choose(video)
                    },
                }
            }
        }
    }
}

#[component]
fn CandidateRow(candidate: Candidate, selected: bool, saving: bool, original: f64, on_choose: EventHandler<String>) -> Element {
    let diff = match candidate.duration {
        Some(d) if original > 0.0 => Some((d - original).round() as i64),
        _ => None,
    };
    let kind = if candidate.kind == "song" { "Música" } else { "Vídeo" };
    let duration_tag = candidate.duration.map(|d| {
        let extra = match diff {
            Some(x) if x != 0 => format!(" ({}{x}s)", if x > 0 { "+" } else { "" }),
            _ => String::new(),
        };
        (format!("{}{extra}", time(d)), diff.is_some_and(|x| x.abs() > 8))
    });
    let score = candidate.score.map(|s| format!("{}% parecida", (s.min(1.0) * 100.0).round().max(0.0) as i64));
    let album = candidate.album.as_ref().map(|a| format!(" · {a}")).unwrap_or_default();
    let video = candidate.video_id.clone();
    rsx! {
        div {
            class: if selected { "cand sel press ps98" } else { "cand press ps98 hov" },
            onclick: move |_| {
                if !selected {
                    on_choose.call(video.clone());
                }
            },
            PreviewThumb { candidate: candidate.clone() }
            div { class: "flex1 col", style: "gap:3px",
                span { class: "t-label l2", "{candidate.title}" }
                span { class: "t-caption c-muted l1", "{candidate.artist}{album}" }
                div { class: "tags",
                    Tag { text: kind.to_string() }
                    if let Some((text, warn)) = duration_tag {
                        Tag { text, warn }
                    }
                    if let Some(score) = score {
                        Tag { text: score }
                    }
                }
            }
            if saving {
                div { style: "color:var(--accent)", Spinner {} }
            } else if selected {
                Icon { name: "check", size: 22.0, color: "var(--accent)", stroke: 3.0 }
            }
        }
    }
}

#[component]
fn Tag(text: String, #[props(default)] warn: bool) -> Element {
    rsx! {
        div { class: if warn { "tag warn" } else { "tag" },
            span { class: if warn { "t-caption c-warning" } else { "t-caption c-muted" }, "{text}" }
        }
    }
}

/// Capinha da versão: tocar nela ouve 30 s do meio (prévia); tocar no resto escolhe.
#[component]
fn PreviewThumb(candidate: Candidate) -> Element {
    let video = candidate.video_id.clone();
    let state = use_memo(move || {
        let p = PREVIEW.read();
        (p.video_id.as_deref() == Some(video.as_str()), p.loading)
    });
    let (current, preview_loading) = state();
    let (id, duration) = (candidate.video_id.clone(), candidate.duration);
    rsx! {
        div {
            class: "thumb",
            title: if current { "Parar prévia" } else { "Ouvir prévia" },
            onclick: move |e: MouseEvent| {
                e.stop_propagation();
                player::toggle_preview(id.clone(), duration);
            },
            if let Some(src) = candidate.thumbnail.clone() {
                img { src: "{src}", loading: "lazy" }
            }
            div { class: if current { "thumb-over cur" } else { "thumb-over" },
                if current && preview_loading {
                    Spinner {}
                } else if current {
                    Icon { name: "square", size: 20.0, color: "var(--accent)", fill: "var(--accent)" }
                } else {
                    Icon { name: "play", size: 20.0, color: TEXT, fill: "#FFFFFF" }
                }
            }
        }
    }
}
