//! Peças básicas: ícone, botões, capas, logo, anel de progresso, equalizador…

use dioxus::prelude::*;

use crate::api::{Playlist, TrackStatus};
use crate::offline::use_offline_state;
use crate::theme::{SURFACE_HIGH, TEXT, TEXT_MUTED};
use crate::{icons, nav, protocol};

/// Escolhe entre dois valores (props `&'static str` não aceitam `if` com literais no rsx).
pub fn pick<T>(cond: bool, a: T, b: T) -> T {
    if cond { a } else { b }
}

pub fn svg(name: &str, size: f64, color: &str, fill: &str, stroke: f64) -> String {
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 24 24" stroke-width="{stroke}" stroke-linecap="round" stroke-linejoin="round" style="stroke:{color};fill:{fill}">{}</svg>"#,
        icons::body(name)
    )
}

/// Ícone do lucide (mesmo desenho do app).
#[component]
pub fn Icon(
    name: &'static str,
    #[props(default = 22.0)] size: f64,
    #[props(default = TEXT.to_string(), into)] color: String,
    #[props(default = "none".to_string(), into)] fill: String,
    #[props(default = 2.0)] stroke: f64,
) -> Element {
    rsx! {
        span { class: "icon", dangerous_inner_html: svg(name, size, &color, &fill, stroke) }
    }
}

#[component]
pub fn IconButton(
    icon: &'static str,
    onclick: EventHandler<MouseEvent>,
    #[props(default = 22.0)] size: f64,
    #[props(default = TEXT.to_string(), into)] color: String,
    /// fundo circular (ex.: botão de play)
    #[props(into)]
    background: Option<String>,
    diameter: Option<f64>,
    #[props(default = "none".to_string(), into)] fill: String,
    #[props(default = 2.0)] stroke: f64,
    #[props(default)] disabled: bool,
    #[props(into)] label: Option<String>,
) -> Element {
    let bx = diameter.unwrap_or(size + 18.0);
    let mut class = String::from("ibtn press ps88");
    if disabled {
        class.push_str(" dis");
    }
    let style = match &background {
        Some(bg) => {
            class.push_str(" solid");
            format!("width:{bx}px;height:{bx}px;background:{bg};--solid:{bg}")
        }
        None => format!("width:{bx}px;height:{bx}px"),
    };
    rsx! {
        div {
            class: "{class}",
            style: "{style}",
            title: label.unwrap_or_default(),
            onclick: move |e: MouseEvent| {
                e.stop_propagation();
                if !disabled {
                    onclick.call(e);
                }
            },
            Icon { name: icon, size, color, fill, stroke }
        }
    }
}

#[component]
pub fn Spinner(#[props(default)] large: bool, #[props(into)] color: Option<String>) -> Element {
    let style = color.map(|c| format!("color:{c}")).unwrap_or_default();
    rsx! {
        div { class: if large { "spinner large" } else { "spinner" }, style: "{style}" }
    }
}

#[component]
pub fn Button(
    #[props(into)] title: String,
    onclick: EventHandler<MouseEvent>,
    #[props(default = "primary")] variant: &'static str,
    icon: Option<&'static str>,
    #[props(default)] loading: bool,
    #[props(default)] disabled: bool,
    #[props(default)] compact: bool,
    #[props(into)] style: Option<String>,
    #[props(into)] class: Option<String>,
) -> Element {
    let fg = match variant {
        "primary" => "var(--ink)",
        "danger" => "var(--danger)",
        _ => "var(--text)",
    };
    let mut cls = format!("btn press {variant}");
    if compact {
        cls.push_str(" compact");
    }
    if disabled {
        cls.push_str(" dis");
    }
    if loading {
        cls.push_str(" busy");
    }
    if let Some(extra) = class {
        cls.push(' ');
        cls.push_str(&extra);
    }
    rsx! {
        div {
            class: "{cls}",
            style: style.unwrap_or_default(),
            onclick: move |e: MouseEvent| {
                e.stop_propagation();
                if !disabled && !loading {
                    onclick.call(e);
                }
            },
            if loading {
                Spinner { color: fg }
            } else {
                if let Some(icon) = icon {
                    Icon { name: icon, size: if compact { 16.0 } else { 18.0 }, color: fg, stroke: 2.2 }
                }
                span { class: "t-label", "{title}" }
            }
        }
    }
}

/// Capa com placeholder e fade-in quando carrega.
#[component]
pub fn Artwork(
    uri: Option<String>,
    size: f64,
    #[props(default = 8.0)] radius: f64,
    color: Option<String>,
    /// largura/altura em CSS (ex.: "var(--cover)"); padrão: `size` px
    #[props(into)]
    css: Option<String>,
    /// desenho enquanto não tem imagem (artista: "user-round")
    #[props(default = "music")]
    placeholder: &'static str,
) -> Element {
    let dim = css.unwrap_or_else(|| format!("{size}px"));
    let bg = color.unwrap_or_else(|| SURFACE_HIGH.to_string());
    rsx! {
        div { class: "art", style: "width:{dim};height:{dim};border-radius:{radius}px;background:{bg}",
            Icon { name: placeholder, size: (size * 0.34).max(14.0), color: "rgba(255,255,255,0.28)" }
            if let Some(uri) = uri {
                img {
                    key: "{uri}",
                    src: "{uri}",
                    loading: "lazy",
                    decoding: "async",
                    "onload": "this.classList.add('ok')",
                    "onerror": "this.style.display='none'",
                }
            }
        }
    }
}

/// Logo (orelha + ondas) com brilho suave atrás, na cor de destaque.
#[component]
pub fn Logo(size: f64, #[props(default = true)] glow: bool) -> Element {
    rsx! {
        div { class: "logo", style: "width:{size}px;height:{size}px",
            if glow {
                div { class: "glow" }
            }
            img { src: "{protocol::BASE}/logo.png" }
        }
    }
}

/// Barra superior das telas internas (voltar + título + ações).
#[component]
pub fn TopBar(
    #[props(into)] title: Option<String>,
    right: Option<Element>,
    #[props(default = "chevron-left")] icon: &'static str,
    on_back: Option<EventHandler<()>>,
) -> Element {
    rsx! {
        div { class: "topbar",
            IconButton {
                icon,
                size: 26.0,
                label: "Voltar",
                onclick: move |_| match on_back {
                    Some(handler) => handler.call(()),
                    None => nav::back(),
                },
            }
            span { class: "t-subtitle l1 topbar-title", "{title.clone().unwrap_or_default()}" }
            div { class: "topbar-right", {right} }
        }
    }
}

#[component]
pub fn EmptyState(
    icon: &'static str,
    #[props(into)] title: String,
    #[props(into)] message: String,
    #[props(into)] action: Option<String>,
    on_action: Option<EventHandler<()>>,
) -> Element {
    rsx! {
        div { class: "empty",
            div { class: "empty-icon",
                Icon { name: icon, size: 30.0, color: TEXT_MUTED }
            }
            span { class: "t-title center", "{title}" }
            span { class: "t-body c-muted center", "{message}" }
            if let (Some(action), Some(handler)) = (action, on_action) {
                Button { title: action, onclick: move |_| handler.call(()) }
            }
        }
    }
}

pub fn ring_svg(size: f64, progress: Option<f64>, color: &str, track: &str, stroke: f64) -> String {
    let r = (size - stroke) / 2.0;
    let c = 2.0 * std::f64::consts::PI * r;
    // progresso desconhecido: arco fixo de 25% (o servidor ainda está resolvendo o vídeo)
    let value = progress.unwrap_or(0.25).clamp(0.04, 1.0);
    let half = size / 2.0;
    format!(
        r#"<svg width="{size}" height="{size}" viewBox="0 0 {size} {size}"><circle cx="{half}" cy="{half}" r="{r}" fill="none" stroke-width="{stroke}" style="stroke:{track}"/><circle cx="{half}" cy="{half}" r="{r}" fill="none" stroke-width="{stroke}" stroke-linecap="round" stroke-dasharray="{c} {c}" stroke-dashoffset="{}" transform="rotate(-90 {half} {half})" style="stroke:{color};transition:stroke-dashoffset .3s"/></svg>"#,
        c * (1.0 - value)
    )
}

#[component]
pub fn ProgressRing(
    size: f64,
    progress: Option<f64>,
    #[props(default = "var(--accent)".to_string(), into)] color: String,
    #[props(default = "rgba(255,255,255,0.15)".to_string(), into)] track: String,
    #[props(default = 2.2)] stroke: f64,
) -> Element {
    rsx! {
        span { class: "ring", style: "width:{size}px;height:{size}px", dangerous_inner_html: ring_svg(size, progress, &color, &track, stroke) }
    }
}

/// Bolinha ✓ na cor de destaque.
#[component]
pub fn CheckBadge(size: f64, #[props(default = 0.7)] scale: f64, #[props(default = 3.4)] stroke: f64, #[props(into)] class: Option<String>) -> Element {
    let class = format!("check {}", class.unwrap_or_default());
    rsx! {
        div { class: "{class}", style: "width:{size}px;height:{size}px",
            Icon { name: "check", size: size * scale, color: "var(--ink)", stroke }
        }
    }
}

/// Barrinhas animadas da faixa tocando — o mesmo desenho das ondas do logo.
#[component]
pub fn Equalizer(playing: bool, #[props(default = 14.0)] size: f64) -> Element {
    let bar = size / 5.0;
    rsx! {
        div { class: if playing { "eq on" } else { "eq" }, style: "width:{size}px;height:{size}px",
            i { style: "width:{bar}px;height:{size}px" }
            i { style: "width:{bar}px;height:{size}px" }
            i { style: "width:{bar}px;height:{size}px" }
        }
    }
}

/// Estado no SERVIDOR, desenhado no próprio item da lista:
///   não está no servidor → item apagado · baixando → a sombra recua da esquerda para a
///   direita (o item "acende") · ainda sem % → pulsa de leve · salva → item normal
#[component]
pub fn ServerShade(status: TrackStatus, progress: Option<f64>) -> Element {
    match (status, progress) {
        (TrackStatus::Cached, _) => rsx! {},
        (TrackStatus::Downloading, None) => rsx! { div { class: "shade pulse" } },
        (TrackStatus::Downloading, Some(p)) => rsx! {
            div { class: "shade fill", style: "transform:scaleX({1.0 - p.clamp(0.0, 1.0)})" }
        },
        _ => rsx! { div { class: "shade" } },
    }
}

/// Estado NO COMPUTADOR: ✓ = baixada para ouvir offline; anel = baixando agora.
#[component]
pub fn PhoneBadge(track_id: String, #[props(default = 14.0)] size: f64) -> Element {
    let state = use_offline_state(&track_id);
    if state.downloaded {
        return rsx! { CheckBadge { size } };
    }
    if state.downloading {
        return rsx! { ProgressRing { size, progress: state.progress, track: "rgba(var(--accent-rgb),0.2)" } };
    }
    rsx! {}
}

#[component]
pub fn ExplicitTag() -> Element {
    rsx! { div { class: "explicit", "E" } }
}

/// Silhuetas para identificar playlists criadas no app (aparecem enquanto estão vazias).
pub const PLAYLIST_ICONS: [(&str, &str); 16] = [
    ("knight", "chess-knight"),
    ("rook", "chess-rook"),
    ("bird", "bird"),
    ("plane", "plane"),
    ("tree", "tree-pine"),
    ("rocket", "rocket"),
    ("cat", "cat"),
    ("fish", "fish"),
    ("mountain", "mountain"),
    ("moon", "moon"),
    ("sun", "sun"),
    ("flame", "flame"),
    ("leaf", "leaf"),
    ("guitar", "guitar"),
    ("headphones", "headphones"),
    ("sailboat", "sailboat"),
];
pub const DEFAULT_PLAYLIST_ICON: &str = "headphones";
const SILHOUETTE: &str = "#7c8580";

pub fn playlist_icon(key: &str) -> &'static str {
    PLAYLIST_ICONS.iter().find(|(k, _)| *k == key).map(|(_, v)| *v).unwrap_or("headphones")
}

#[component]
pub fn IconCover(icon: Option<String>, size: f64, #[props(default = 6.0)] radius: f64, #[props(into)] css: Option<String>) -> Element {
    let name = playlist_icon(icon.as_deref().unwrap_or(DEFAULT_PLAYLIST_ICON));
    let dim = css.unwrap_or_else(|| format!("{size}px"));
    rsx! {
        div { class: "icover", style: "width:{dim};height:{dim};border-radius:{radius}px",
            Icon { name, size: size * 0.46, color: SILHOUETTE, fill: SILHOUETTE, stroke: 1.4 }
        }
    }
}

/// Mosaico com as capas das 1–4 primeiras músicas.
#[component]
fn Mosaic(covers: Vec<String>, size: f64, radius: f64, css: Option<String>) -> Element {
    let dim = css.unwrap_or_else(|| format!("{size}px"));
    let half = size / 2.0;
    let (template, first) = match covers.len() {
        1 => ("grid-template-columns:1fr;grid-template-rows:1fr", ""),
        2 => ("grid-template-columns:1fr 1fr;grid-template-rows:1fr", ""),
        3 => ("grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr", "grid-row:span 2"),
        _ => ("grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr", ""),
    };
    rsx! {
        div { class: "mosaic", style: "width:{dim};height:{dim};border-radius:{radius}px;{template}",
            for (i , uri) in covers.iter().take(4).enumerate() {
                div { key: "{i}{uri}", style: if i == 0 { first } else { "" },
                    Artwork { uri: uri.clone(), size: half, radius: 0.0 }
                }
            }
        }
    }
}

/// Capa de qualquer playlist: importada usa a imagem dela; criada no app usa o mosaico
/// das primeiras músicas ou, vazia, o ícone escolhido.
#[component]
pub fn PlaylistCover(playlist: Playlist, size: f64, #[props(default = 6.0)] radius: f64, #[props(into)] css: Option<String>) -> Element {
    if playlist.source.is_none() {
        if !playlist.covers.is_empty() {
            return rsx! { Mosaic { covers: playlist.covers.clone(), size, radius, css } };
        }
        return rsx! { IconCover { icon: playlist.icon.clone(), size, radius, css } };
    }
    let uri = if size > 120.0 {
        playlist.image.clone().or(playlist.image_small.clone())
    } else {
        playlist.image_small.clone().or(playlist.image.clone())
    };
    rsx! { Artwork { uri, size, radius, color: playlist.color.clone(), css } }
}

/// Capa de "Músicas curtidas": gradiente da cor de destaque com coração.
#[component]
pub fn LikedCover(size: f64, #[props(default = 6.0)] radius: f64, #[props(into)] css: Option<String>) -> Element {
    let dim = css.unwrap_or_else(|| format!("{size}px"));
    rsx! {
        div {
            class: "gcover",
            style: "width:{dim};height:{dim};border-radius:{radius}px;background:linear-gradient(135deg, var(--accent), var(--accent-deep), #0b0f0d)",
            Icon { name: "heart", size: size * 0.38, color: "#FFFFFF", fill: "#FFFFFF" }
        }
    }
}

/// Capa de "Últimas tocadas": relógio sobre gradiente escuro.
#[component]
pub fn LastPlayedCover(size: f64, #[props(default = 6.0)] radius: f64, #[props(into)] css: Option<String>) -> Element {
    let dim = css.unwrap_or_else(|| format!("{size}px"));
    rsx! {
        div {
            class: "gcover",
            style: "width:{dim};height:{dim};border-radius:{radius}px;background:linear-gradient(135deg, #2b3330, #121715)",
            Icon { name: "history", size: size * 0.4, color: "var(--accent)", stroke: 2.2 }
        }
    }
}
