use dioxus::prelude::*;

use crate::api::{self, SystemInfo};
use crate::format::{bytes, initial};
use crate::nav::{self, Route};
use crate::offline::ITEMS;
use crate::resources::{use_cached, use_on_data};
use crate::rt;
use crate::settings::{self, SETTINGS};
use crate::theme::{ACCENTS, TEXT, TEXT_FAINT, WARNING};
use crate::ui::kit::*;
use crate::ui::overlays::UpdateBanner;
use crate::uistate::{alert, toast, ButtonStyle, Tone};
use crate::{player, update};

#[component]
pub fn SettingsScreen() -> Element {
    let (user, is_admin, accent) = {
        let s = SETTINGS.read();
        (s.user.clone(), s.is_admin(), s.accent())
    };
    let offline = use_memo(|| {
        let items = ITEMS.read();
        (items.len(), items.values().map(|i| i.size).sum::<u64>())
    });
    let system = use_cached("system".into(), api::system);
    let data = system.data.clone();

    // nome/papel vêm do servidor (ex.: o token virou admin)
    use_on_data(&system.data, |d: &SystemInfo| {
        let (user, is_admin) = {
            let s = SETTINGS.peek();
            (s.user.clone(), s.is_admin())
        };
        if d.user != user || (d.role == "admin") != is_admin {
            settings::refresh_identity(d.user.clone(), d.role.clone());
        }
    });

    // downloads em andamento: atualiza enquanto a tela está aberta
    use_hook(|| {
        spawn(async {
            loop {
                rt::sleep(3000).await;
                crate::resources::load("system", true);
            }
        })
    });

    let logout = move |_| {
        spawn_forever(async {
            let choice = alert(
                "Desconectar?",
                Some("Você vai precisar do token de novo para entrar.".into()),
                &[("Cancelar", ButtonStyle::Cancel), ("Desconectar", ButtonStyle::Destructive)],
            )
            .await;
            if choice == Some(1) {
                player::reset();
                settings::disconnect();
            }
        });
    };
    let cancel_queue = move |_| {
        spawn_forever(async {
            match api::cancel_downloads().await {
                Ok(r) => {
                    toast(format!("{} downloads cancelados", r.removed), Tone::Success);
                    crate::resources::load("system", true);
                }
                Err(err) => toast(err.message, Tone::Error),
            }
        });
    };

    let storage = data.as_ref().map(|d| d.storage.clone());
    let used = storage.as_ref().and_then(|s| match (s.total_bytes, s.free_bytes) {
        (Some(t), Some(f)) if t > 0.0 => Some(1.0 - f / t),
        _ => None,
    });
    let (offline_count, offline_bytes) = offline();
    let error = if data.is_none() { system.error.clone() } else { None };

    rsx! {
        TopBar { title: "Ajustes" }
        div { class: "scroll",
            div { class: "settings",
                div { class: "profile",
                    div { class: "avatar", style: "width:58px;height:58px",
                        span { class: "t-display", "{initial(&user, 'E')}" }
                    }
                    div { class: "flex1 col", style: "gap:2px",
                        span { class: "t-title", if user.is_empty() { "Escutify" } else { "{user}" } }
                        if is_admin {
                            div { class: "badge",
                                Icon { name: "shield-check", size: 13.0, color: "var(--accent)" }
                                span { class: "t-caption c-accent", "Administrador" }
                            }
                        }
                    }
                }

                if is_admin {
                    div { class: "col", style: "gap:10px",
                        div { class: "access-row press ps98", onclick: move |_| nav::push(Route::Access),
                            Icon { name: "users", size: 22.0, color: TEXT }
                            div { class: "flex1 col", style: "gap:2px",
                                span { class: "t-strong", "Acessos" }
                                span { class: "t-caption c-muted", "Gerar, revogar e ver o espaço de cada pessoa" }
                            }
                            Icon { name: "chevron-right", size: 20.0, color: TEXT_FAINT }
                        }
                        div { class: "access-row press ps98", onclick: move |_| nav::push(Route::DownloadQueue),
                            Icon { name: "cloud-download", size: 22.0, color: TEXT }
                            div { class: "flex1 col", style: "gap:2px",
                                span { class: "t-strong", "Fila de downloads" }
                                span { class: "t-caption c-muted", "O que está na fila do servidor e quanto já foi salvo" }
                            }
                            Icon { name: "chevron-right", size: 20.0, color: TEXT_FAINT }
                        }
                    }
                }

                Section { title: "Servidor",
                    if let Some(error) = error {
                        span { class: "t-body c-danger", "{error.message}" }
                    }
                    Row {
                        label: "Storagebox",
                        value: match &storage {
                            Some(s) if s.available => "Montado".to_string(),
                            Some(_) => "NÃO montado — músicas não são salvas".to_string(),
                            None => "…".to_string(),
                        },
                        tone: if storage.as_ref().is_some_and(|s| !s.available) { Some("var(--danger)".to_string()) } else { None },
                    }
                    Row {
                        label: "Músicas salvas",
                        value: data.as_ref().map(|d| format!("{} · {}", d.cache.files, bytes(d.cache.bytes))).unwrap_or_else(|| "…".into()),
                    }
                    if let Some(free) = storage.as_ref().and_then(|s| s.free_bytes) {
                        Row {
                            label: "Espaço livre",
                            value: format!("{} de {}", bytes(free), bytes(storage.as_ref().and_then(|s| s.total_bytes).unwrap_or(0.0))),
                            extra: used.map(|u| rsx! { ProgressRing { size: 18.0, progress: Some(u), stroke: 3.0 } }),
                        }
                    }
                    if let Some(info) = data.clone() {
                        YoutubeRow { info: (*info).clone() }
                    }
                    Row {
                        label: "yt-dlp",
                        value: data.as_ref().map(|d| format!("{}{}", d.ytdlp, if d.js_runtime { "" } else { " · sem Deno!" })).unwrap_or_else(|| "…".into()),
                    }
                    Row { label: "API", value: data.as_ref().map(|d| format!("v{}", d.version)).unwrap_or_else(|| "…".into()) }
                }

                Section { title: "Downloads no servidor",
                    if data.as_ref().is_some_and(|d| d.downloads.active.is_empty() && d.downloads.queued == 0) {
                        span { class: "t-body c-muted", "Nada baixando agora." }
                    }
                    for job in data.as_ref().map(|d| d.downloads.active.clone()).unwrap_or_default() {
                        Row {
                            key: "{job.video_id}",
                            label: job.video_id.clone(),
                            value: job.progress.map(|p| format!("{}%", (p * 100.0).round() as i64)).unwrap_or(job.state.clone()),
                            extra: rsx! { ProgressRing { size: 18.0, progress: job.progress, stroke: 3.0 } },
                        }
                    }
                    if let Some(queued) = data.as_ref().map(|d| d.downloads.queued).filter(|q| *q > 0) {
                        Row { label: "Na fila", value: format!("{queued} músicas") }
                        Button { title: "Cancelar fila", variant: "secondary", compact: true, class: "inline-btn", onclick: cancel_queue }
                    }
                }

                Section { title: "Reprodução",
                    {
                        let on = SETTINGS.read().autoplay;
                        rsx! {
                            div { class: "srow press", onclick: move |_| settings::set_autoplay(!on),
                                div { class: "flex1 col", style: "gap:2px",
                                    span { class: "t-body c-muted", "Reprodução automática" }
                                    span { class: "t-caption c-faint", "Quando a fila acaba, continua com músicas parecidas" }
                                }
                                div { class: if on { "switch on" } else { "switch" }, role: "switch", aria_checked: "{on}" }
                            }
                        }
                    }
                }

                Section { title: "Computador",
                    Row {
                        label: "Baixadas no computador",
                        value: if offline_count > 0 { format!("{offline_count} · {}", bytes(offline_bytes as f64)) } else { "Nenhuma".to_string() },
                    }
                }

                Section { title: "Cor de destaque",
                    div { class: "swatches",
                        for item in ACCENTS {
                            div { key: "{item.key}", class: "swatch-item press", onclick: move |_| settings::set_accent(item.key),
                                div {
                                    class: if item.key == accent.key { "swatch sel" } else { "swatch" },
                                    style: "background:{item.color}",
                                    if item.key == accent.key {
                                        Icon { name: "check", size: 20.0, color: item.ink, stroke: 3.0 }
                                    }
                                }
                                span { class: if item.key == accent.key { "t-caption" } else { "t-caption c-muted" }, "{item.name}" }
                            }
                        }
                    }
                }

                Section { title: "App",
                    Row { label: "Versão", value: update::VERSION.to_string() }
                    UpdateBanner {}
                }

                Button { title: "Desconectar", variant: "danger", icon: "log-out", style: "margin-top:4px", onclick: logout }

                div { class: "about",
                    Logo { size: 56.0 }
                    span { class: "t-caption c-faint center", "Escutify · suas playlists, tocando do seu servidor" }
                }
            }
        }
    }
}

#[component]
fn Section(title: &'static str, children: Element) -> Element {
    rsx! {
        div { class: "ssection",
            span { class: "t-overline c-muted", "{title}" }
            div { class: "card", {children} }
        }
    }
}

/// O YouTube costuma barrar IPs de datacenter: mostra se o servidor foi barrado recentemente.
#[component]
fn YoutubeRow(info: SystemInfo) -> Element {
    let yt = &info.youtube;
    let minutes = yt.last_error_at.map(|t| ((rt::now_ms() / 1000.0 - t) / 60.0).round() as i64);
    let recent = minutes.is_some_and(|m| m < 60);
    let value = if yt.fallback_active {
        format!("Barrado há {} min · usando {}", minutes.unwrap_or(0), yt.client)
    } else if recent {
        format!("Barrado há {} min", minutes.unwrap_or(0))
    } else {
        "OK".to_string()
    };
    rsx! {
        Row { label: "YouTube", value, tone: if recent { Some(WARNING.to_string()) } else { None } }
    }
}

#[component]
fn Row(#[props(into)] label: String, value: String, tone: Option<String>, extra: Option<Element>) -> Element {
    let color = tone.unwrap_or_else(|| TEXT.to_string());
    rsx! {
        div { class: "srow",
            span { class: "t-body c-muted l1 flex1", "{label}" }
            {extra}
            span { class: "t-label l2 srow-value", style: "color:{color}", "{value}" }
        }
    }
}
