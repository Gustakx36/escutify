use dioxus::prelude::*;

use crate::api::{self, PlaylistDetail, Track, TrackStatus};
use crate::format::{initial, plural, total};
use crate::live::{mark_stopped, nudge_live, seed_playlists, seed_tracks, use_playlist_live};
use crate::nav::{self, PlaylistParams};
use crate::offline::{self, use_any_downloading, use_offline_count};
use crate::player::{PlaySource, SourceKind};
use crate::resources::{self, invalidate, use_cached, use_derived, use_on_data};
use crate::rt;
use crate::settings::SETTINGS;
use crate::theme::{DANGER, TEXT_MUTED};
use crate::ui::collection::Collection;
use crate::ui::kit::*;
use crate::ui::overlays::{confirm_remove_playlist, freed_message, open_url};
use crate::ui::rows::{use_playlist_saved, DownloadBar};
use crate::ui::sheet::{Sheet, SheetItem};
use crate::ui::Shared;
use crate::uistate::{alert, ask_name, toast, ButtonStyle, NameAnswer, Tone};

/// Playlist da pessoa (abas) ou, só leitura, a de outra pessoa (admin → Acessos).
#[component]
pub fn PlaylistScreen(params: PlaylistParams, read_only: bool) -> Element {
    let id = params.id.clone();
    let key = format!("playlist:{id}");
    let is_admin = SETTINGS.read().is_admin();
    let fetch_id = id.clone();
    let playlist = use_cached(key.clone(), move || api::playlist(fetch_id.clone()));
    use_on_data(&playlist.data, |d: &PlaylistDetail| {
        seed_tracks(&d.tracks, false);
        seed_playlists(std::slice::from_ref(&d.base));
    });
    let tracks = use_derived(&playlist.data, |d: &PlaylistDetail| d.tracks.clone());
    let mut menu = use_signal(|| false);
    let mut busy = use_signal(|| false);

    // logo após importar, o servidor ainda busca capas e versões no YouTube: atualiza
    // (só as faixas que mudaram re-renderizam)
    {
        let key = key.clone();
        use_hook(move || {
            spawn(async move {
                loop {
                    rt::sleep(4000).await;
                    if resources::get::<PlaylistDetail>(&key).is_some_and(|d| d.base.syncing) {
                        resources::load(&key, true);
                    }
                }
            })
        });
    }

    let (Some(data), Some(tracks)) = (playlist.data.clone(), tracks) else {
        let error = playlist.error.clone();
        return rsx! {
            div { class: "centerfill",
                if let Some(error) = error {
                    EmptyState {
                        icon: "music",
                        title: "Não deu para abrir",
                        message: error.message,
                        action: "Tentar de novo",
                        on_action: move |_| playlist.refresh(),
                    }
                } else {
                    Spinner { large: true }
                }
            }
        };
    };

    let mut download_all = {
        let id = id.clone();
        move || {
            menu.set(false);
            busy.set(true);
            let id = id.clone();
            spawn_forever(async move {
                match api::download_playlist(id).await {
                    Ok(r) => {
                        nudge_live();
                        toast(
                            if r.queued > 0 { format!("{} na fila do servidor", plural(r.queued, "música entrou", "músicas entraram")) } else { "Tudo já está salvo".into() },
                            Tone::Success,
                        );
                    }
                    Err(err) => toast(err.message, Tone::Error),
                }
                busy.set(false);
            });
        }
    };
    let mut stop_download = {
        let id = id.clone();
        move || {
            menu.set(false);
            busy.set(true);
            let id = id.clone();
            spawn_forever(async move {
                match api::cancel_playlist_download(id.clone()).await {
                    Ok(_) => {
                        mark_stopped(&id);
                        nudge_live();
                        toast("Download parado", Tone::Success);
                    }
                    Err(err) => toast(err.message, Tone::Error),
                }
                busy.set(false);
            });
        }
    };
    let mut rename = {
        let (id, key, current) = (id.clone(), key.clone(), data.base.name.clone());
        move || {
            menu.set(false);
            let (id, key, current) = (id.clone(), key.clone(), current.clone());
            spawn_forever(async move {
                let Some(NameAnswer::Name(name)) = ask_name("Renomear playlist".into(), current, "Salvar", None).await else { return };
                match api::rename_playlist(id, name).await {
                    Ok(renamed) => {
                        if let Some(current) = resources::get::<PlaylistDetail>(&key) {
                            let mut next = (*current).clone();
                            next.base.name = renamed.name;
                            resources::set(&key, next);
                        }
                        invalidate(&["home", "playlists"]);
                    }
                    Err(err) => toast(err.message, Tone::Error),
                }
            });
        }
    };
    let mut remove = {
        let (id, name) = (id.clone(), data.base.name.clone());
        move || {
            menu.set(false);
            let (id, name) = (id.clone(), name.clone());
            spawn_forever(async move {
                let Some(audio) = confirm_remove_playlist(&name, is_admin).await else { return };
                match api::delete_playlist(id, audio).await {
                    Ok(freed) => {
                        invalidate(&["home", "playlists", "library:"]);
                        toast(freed_message("Playlist apagada", &freed), Tone::Success);
                        nav::back();
                    }
                    Err(err) => toast(err.message, Tone::Error),
                }
            });
        }
    };

    let base = data.base.clone();
    let source_url = base.source_url.clone();
    let source_label = if base.source.as_deref() == Some("youtube") { "Abrir no YouTube Music" } else { "Abrir no Spotify" };
    let (mut start1, mut stop1) = (download_all.clone(), stop_download.clone());
    // a lista mudou (atualizou): os botões do computador recalculam os ids
    let tracks_key = std::rc::Rc::as_ptr(&tracks.0) as usize;

    rsx! {
        Collection {
            source: PlaySource::new(SourceKind::Playlist, Some(&id), base.name.clone()),
            title: base.name.clone(),
            color: base.color.clone().or(params.color.clone()),
            cover: rsx! { PlaylistCover { playlist: base.clone(), size: 232.0, radius: 10.0, css: "var(--cover)" } },
            tracks: tracks.clone(),
            top_right: if read_only { None } else { Some(rsx! { IconButton { icon: "ellipsis-vertical", label: "Mais opções", onclick: move |_| menu.set(true) } }) },
            meta: rsx! { PlaylistMeta { playlist: data.clone() } },
            actions: if read_only { None } else {
                Some(rsx! {
                    DownloadButton {
                        key: "{base.id}",
                        playlist: data.clone(),
                        busy: busy(),
                        on_start: move |_| start1(),
                        on_stop: move |_| stop1(),
                    }
                    PhoneButton { key: "{tracks_key}", tracks: tracks.clone() }
                })
            },
        }
        if menu() {
            Sheet { on_close: move |_| menu.set(false),
                SheetItem { icon: "pencil", label: "Renomear", onclick: move |_| rename() }
                MenuDownloadItem {
                    key: "{base.id}",
                    playlist: data.clone(),
                    on_start: move |_| download_all(),
                    on_stop: move |_| stop_download(),
                }
                MenuPhoneItem { key: "{tracks_key}", tracks: tracks.clone(), on_done: move |_| menu.set(false) }
                if let Some(url) = source_url {
                    SheetItem {
                        icon: "external-link",
                        label: source_label,
                        onclick: move |_| {
                            menu.set(false);
                            open_url(url.clone());
                        },
                    }
                }
                SheetItem { icon: "trash-2", label: "Apagar playlist", color: DANGER, onclick: move |_| remove() }
            }
        }
    }
}

/// Dono, total e — só enquanto o servidor baixa — a barra de progresso.
#[component]
fn PlaylistMeta(playlist: std::rc::Rc<PlaylistDetail>) -> Element {
    let base = &playlist.base;
    let owner = base.owner.clone();
    let letter = initial(owner.as_deref().unwrap_or("?"), '?');
    let owner_name = owner.clone().unwrap_or_else(|| "Você".into());
    let summary = format!("{} · {}", plural(base.track_count, "música", "músicas"), total(base.duration_ms));
    rsx! {
        div { class: "owner",
            div { class: "avatar22",
                span { class: "t-overline", "{letter}" }
            }
            span { class: "t-label", "{owner_name}" }
        }
        span { class: "t-caption c-muted", "{summary}" }
        DownloadBar { key: "{base.id}", playlist: base.clone() }
    }
}

/// ☁ salvar tudo no servidor ↔ ■ parar, conforme a fila no servidor (tempo real).
#[component]
fn DownloadButton(playlist: std::rc::Rc<PlaylistDetail>, busy: bool, on_start: EventHandler<()>, on_stop: EventHandler<()>) -> Element {
    let live = use_playlist_live(&playlist.base.id, playlist.base.cached_count);
    let saved = use_playlist_saved(&playlist.base);
    if live.queued > 0 {
        return rsx! {
            IconButton { icon: "circle-stop", color: "var(--accent)", disabled: busy, label: "Parar download", onclick: move |_| on_stop.call(()) }
        };
    }
    rsx! {
        IconButton {
            icon: "cloud-download",
            color: if saved.server { "var(--accent)" } else { TEXT_MUTED },
            disabled: busy,
            label: if saved.server { "Tudo salvo no servidor" } else { "Salvar tudo no servidor" },
            onclick: move |_| on_start.call(()),
        }
    }
}

fn available_ids(tracks: &[Track]) -> Vec<String> {
    tracks.iter().filter(|t| t.status != TrackStatus::Unavailable).map(|t| t.id.clone()).collect()
}

/// ⤓ baixar a playlist inteira no computador (anel enquanto baixa; na cor de destaque quando completa).
#[component]
fn PhoneButton(tracks: Shared<Vec<Track>>) -> Element {
    let ids = use_hook(|| available_ids(&tracks));
    let on_phone = use_offline_count(ids.clone());
    let downloading = use_any_downloading(ids.clone());
    let total_ids = ids.len();
    let complete = total_ids > 0 && on_phone() >= total_ids;
    if downloading() {
        let ratio = if total_ids > 0 { on_phone() as f64 / total_ids as f64 } else { 0.0 };
        return rsx! {
            div { class: "ringbtn",
                ProgressRing { size: 26.0, progress: Some(ratio), track: "rgba(var(--accent-rgb),0.18)", stroke: 3.0 }
            }
        };
    }
    rsx! {
        IconButton {
            icon: "arrow-down-to-line",
            color: if complete { "var(--accent)" } else { TEXT_MUTED },
            label: if complete { "Remover do computador" } else { "Baixar no computador" },
            onclick: move |_| {
                if complete {
                    let ids = ids.clone();
                    spawn_forever(async move {
                        let choice = alert(
                            "Remover do computador?",
                            Some(format!("As {} músicas desta playlist saem do computador.", ids.len())),
                            &[("Cancelar", ButtonStyle::Cancel), ("Remover", ButtonStyle::Destructive)],
                        )
                        .await;
                        if choice == Some(1) {
                            offline::remove(&ids);
                        }
                    });
                    return;
                }
                let queued = offline::download(&tracks);
                if queued > 0 {
                    toast(format!("Baixando {} no computador", plural(queued as i64, "música", "músicas")), Tone::Success);
                }
            },
        }
    }
}

#[component]
fn MenuDownloadItem(playlist: std::rc::Rc<PlaylistDetail>, on_start: EventHandler<()>, on_stop: EventHandler<()>) -> Element {
    let live = use_playlist_live(&playlist.base.id, playlist.base.cached_count);
    if live.queued > 0 {
        return rsx! {
            SheetItem {
                icon: "circle-stop",
                label: "Parar download no servidor",
                hint: format!("{} ainda na fila", plural(live.queued, "música", "músicas")),
                onclick: move |_| on_stop.call(()),
            }
        };
    }
    rsx! {
        SheetItem { icon: "cloud-download", label: "Salvar tudo no servidor", onclick: move |_| on_start.call(()) }
    }
}

#[component]
fn MenuPhoneItem(tracks: Shared<Vec<Track>>, on_done: EventHandler<()>) -> Element {
    let ids = use_hook(|| tracks.iter().map(|t| t.id.clone()).collect::<Vec<_>>());
    let on_phone = use_offline_count(ids.clone())();
    if on_phone > 0 {
        return rsx! {
            SheetItem {
                icon: "monitor",
                label: "Remover do computador",
                hint: format!("{} no computador", plural(on_phone as i64, "música baixada", "músicas baixadas")),
                onclick: move |_| {
                    on_done.call(());
                    offline::remove(&ids);
                },
            }
        };
    }
    rsx! {
        SheetItem {
            icon: "arrow-down-to-line",
            label: "Baixar no computador",
            onclick: move |_| {
                on_done.call(());
                offline::download(&tracks);
            },
        }
    }
}
