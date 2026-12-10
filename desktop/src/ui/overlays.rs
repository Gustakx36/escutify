//! O que abre por cima de tudo: ações da faixa, menu do "+", criar playlist, pergunta de
//! nome, diálogos e avisos.

use std::future::Future;

use dioxus::prelude::*;

use crate::api::{self, ApiError, Freed, NameChoice, Playlist, PlaylistDetail, Track, TrackStatus};
use crate::bridge;
use crate::format;
use crate::live::{seed_tracks, set_liked, use_live};
use crate::nav::{self, Route};
use crate::offline::{self, use_offline_state};
use crate::player::{self, use_has_active, PlaySource, SourceKind};
use crate::resources::{self, invalidate, use_cached};
use crate::settings::SETTINGS;
use crate::theme::{DANGER, MINI_PLAYER_HEIGHT, TAB_BAR_HEIGHT, TEXT, WARNING};
use crate::ui::kit::*;
use crate::ui::sheet::{Sheet, SheetItem};
use crate::uistate::*;
use crate::update::{self, Phase, UPDATE};
use crate::rt;

// ── diálogos auxiliares ──

/// Apagar playlist. Só o admin escolhe apagar também as músicas do servidor (as que não
/// estão em outra playlist/curtida); os outros só tiram da biblioteca.
pub async fn confirm_remove_playlist(name: &str, is_admin: bool) -> Option<&'static str> {
    if !is_admin {
        let choice = alert(format!("Apagar “{name}”?"), None, &[("Cancelar", ButtonStyle::Cancel), ("Apagar", ButtonStyle::Destructive)]).await;
        return (choice == Some(1)).then_some("keep");
    }
    let choice = alert(
        format!("Apagar “{name}”?"),
        Some("As músicas salvas podem ficar no servidor ou ser apagadas.".into()),
        &[("Cancelar", ButtonStyle::Cancel), ("Só a playlist", ButtonStyle::Default), ("Apagar músicas", ButtonStyle::Destructive)],
    )
    .await;
    match choice {
        Some(1) => Some("keep"),
        Some(2) => Some("delete"),
        _ => None,
    }
}

pub fn freed_message(prefix: &str, freed: &Freed) -> String {
    if freed.deleted_files == 0 {
        return prefix.to_string();
    }
    format!(
        "{prefix} · {} ({})",
        format::plural(freed.deleted_files, "música apagada", "músicas apagadas"),
        format::bytes(freed.freed_bytes)
    )
}

/// Roda `action` (importar, salvar playlist da busca, criar). Se o servidor disser que já
/// existe uma playlist com esse nome, pergunta: renomear ou manter o nome igual — e tenta
/// de novo com a resposta. Ok(None) = cancelou.
pub async fn with_name_conflict<T, F, Fut>(action: F) -> Result<Option<T>, ApiError>
where
    F: Fn(NameChoice) -> Fut,
    Fut: Future<Output = Result<T, ApiError>>,
{
    let mut choice = NameChoice::default();
    for _ in 0..4 {
        match action(choice.clone()).await {
            Ok(value) => return Ok(Some(value)),
            Err(err) if err.code == "name_exists" => {
                let taken = err.detail.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let answer = ask_name(format!("Você já tem “{taken}”"), format!("{taken} 2"), "Usar este nome", Some("Manter nome igual")).await;
                choice = match answer {
                    None => return Ok(None),
                    Some(NameAnswer::Keep) => NameChoice { name: None, allow_duplicate_name: true },
                    Some(NameAnswer::Name(name)) => NameChoice { name: Some(name), allow_duplicate_name: false },
                };
            }
            Err(err) => return Err(err),
        }
    }
    Ok(None)
}

// ── ações da faixa ──

#[component]
pub fn TrackActionsSheet() -> Element {
    let current = TRACK_ACTIONS();
    let Some((track, source)) = current else { return rsx! {} };
    rsx! {
        Sheet { on_close: move |_| *TRACK_ACTIONS.write() = None,
            ActionsContent { key: "{track.id}", track: track.clone(), source: source.clone() }
        }
    }
}

#[component]
fn ActionsContent(track: Track, source: PlaySource) -> Element {
    let mut picking = use_signal(|| false);
    if picking() {
        return rsx! {
            PlaylistPicker { track, on_back: move |_| picking.set(false) }
        };
    }
    rsx! {
        Actions { track, source, on_pick: move |_| picking.set(true) }
    }
}

fn close_actions() {
    *TRACK_ACTIONS.write() = None;
}

/// Fecha a folha e roda a ação; avisa sucesso/erro.
fn run<F, Fut>(action: F, message: Option<String>)
where
    F: FnOnce() -> Fut + 'static,
    Fut: Future<Output = Result<(), ApiError>> + 'static,
{
    close_actions();
    spawn_forever(async move {
        match action().await {
            Ok(()) => {
                if let Some(message) = message {
                    toast(message, Tone::Success);
                }
            }
            Err(err) => toast(err.message, Tone::Error),
        }
    });
}

#[component]
fn Actions(track: Track, source: PlaySource, on_pick: EventHandler<()>) -> Element {
    let (user, is_admin) = {
        let s = SETTINGS.read();
        (s.user.clone(), s.is_admin())
    };
    let live = use_live(&track);
    // dentro de uma playlist sua (não na visão de admin de outra pessoa)
    let own_playlist = source.kind == SourceKind::Playlist
        && source.id.as_ref().is_some_and(|id| resources::get::<Vec<Playlist>>("playlists").is_some_and(|list| list.iter().any(|p| &p.id == id)));
    let status_text = match live.status {
        TrackStatus::Cached => "Salva no seu servidor",
        TrackStatus::Downloading => "Salvando no servidor agora",
        TrackStatus::Ready => "Ainda não salva — fica salva no primeiro play",
        TrackStatus::Pending => "Procurando no YouTube…",
        TrackStatus::Unavailable => "Não encontrada no YouTube — escolha uma versão",
    };
    let uncertain = track.matched.as_ref().is_some_and(|m| !m.confident);
    let version_hint = match &track.matched {
        Some(m) if !m.confident => Some("Versão incerta: confira se é a certa".to_string()),
        Some(m) => m.title.as_ref().map(|t| format!("Atual: {t}")),
        None => None,
    };
    let saved_by_hint = track.saved_by.as_ref().filter(|s| **s != user).map(|s| format!("Salva por {s}"));
    let liked = live.liked;

    let t_like = track.clone();
    let t_remove = track.clone();
    let s_remove = source.clone();
    let t_next = track.clone();
    let s_next = source.clone();
    let t_queue = track.clone();
    let s_queue = source.clone();
    let t_artist = track.clone();
    let t_radio = track.clone();
    let has_artist = ARTISTS_SUPPORTED() && !track.artist_refs().is_empty();
    let t_version = track.clone();
    let t_delete = track.clone();
    let video = track.matched.as_ref().map(|m| m.video_id.clone());

    rsx! {
        div {
            div { class: "row", style: "gap:14px;padding:0 20px 14px",
                Artwork { uri: track.image_small.clone().or(track.image.clone()), size: 52.0, radius: 6.0, color: track.color.clone() }
                div { class: "flex1 col", style: "gap:3px",
                    span { class: "t-subtitle l1", "{track.title}" }
                    span { class: "t-caption c-muted l1", "{track.artist}" }
                    div { class: "line6", style: "margin-top:3px",
                        PhoneBadge { track_id: track.id.clone(), size: 13.0 }
                        span { class: if live.status == TrackStatus::Cached { "t-caption c-accent" } else { "t-caption c-faint" }, "{status_text}" }
                    }
                }
            }
            div { class: "divider" }
            SheetItem {
                icon: pick(liked, "heart-off", "heart"),
                label: if liked { "Remover das curtidas" } else { "Curtir" },
                onclick: move |_| {
                    let t = t_like.clone();
                    run(
                        move || async move {
                            set_liked(&t, !liked).await?;
                            invalidate(&["liked", "home", "library:"]);
                            Ok(())
                        },
                        Some(if liked { "Removida das curtidas" } else { "Adicionada às curtidas" }.into()),
                    )
                },
            }
            PhoneItem { track: track.clone() }
            SheetItem { icon: "list-video", label: "Adicionar à playlist", onclick: move |_| on_pick.call(()) }
            if own_playlist {
                SheetItem {
                    icon: "list-minus",
                    label: "Remover desta playlist",
                    onclick: move |_| {
                        let t = t_remove.clone();
                        let s = s_remove.clone();
                        let message = format!("Removida de “{}”", s.name);
                        run(
                            move || async move {
                                let playlist_id = s.id.clone().unwrap_or_default();
                                api::remove_from_playlist(playlist_id.clone(), t.id.clone()).await?;
                                // tira só essa linha da tela; o resto da lista não re-renderiza
                                let key = format!("playlist:{playlist_id}");
                                if let Some(detail) = resources::get::<PlaylistDetail>(&key) {
                                    let mut next = (*detail).clone();
                                    next.tracks.retain(|x| x.id != t.id);
                                    next.base.track_count -= 1;
                                    resources::set(&key, next);
                                }
                                invalidate(&["playlists", "home", "library:"]);
                                Ok(())
                            },
                            Some(message),
                        )
                    },
                }
            }
            SheetItem {
                icon: "list-plus",
                label: "Tocar em seguida",
                onclick: move |_| {
                    let (t, s) = (t_next.clone(), s_next.clone());
                    run(move || async move { player::play_next(&t, &s); Ok(()) }, Some("Toca em seguida".into()))
                },
            }
            SheetItem {
                icon: "list-end",
                label: "Adicionar à fila",
                onclick: move |_| {
                    let (t, s) = (t_queue.clone(), s_queue.clone());
                    run(move || async move { player::add_to_queue(&t, &s); Ok(()) }, Some("Adicionada à fila".into()))
                },
            }
            if live.status != TrackStatus::Unavailable {
                SheetItem {
                    icon: "radio",
                    label: "Ir para o rádio da música",
                    hint: "Ela e as parecidas, como no YouTube Music".to_string(),
                    onclick: move |_| {
                        close_actions();
                        nav::open_radio(t_radio.clone());
                    },
                }
            }
            if has_artist {
                SheetItem {
                    icon: "mic-vocal",
                    label: "Ir para o artista",
                    onclick: move |_| {
                        close_actions();
                        go_to_artist(&t_artist);
                    },
                }
            }
            SheetItem {
                icon: "disc-3",
                label: "Escolher outra versão",
                hint: version_hint,
                color: if uncertain { WARNING } else { TEXT },
                onclick: move |_| {
                    close_actions();
                    nav::push(Route::ChooseVersion(Box::new(t_version.clone())));
                },
            }
            if live.status == TrackStatus::Cached && is_admin {
                SheetItem {
                    icon: "trash-2",
                    label: "Apagar do servidor",
                    hint: saved_by_hint,
                    color: DANGER,
                    onclick: move |_| {
                        close_actions();
                        let t = t_delete.clone();
                        spawn_forever(async move {
                            let choice = alert(
                                "Apagar do servidor?",
                                Some("Se tocar de novo, ela é baixada outra vez.".into()),
                                &[("Cancelar", ButtonStyle::Cancel), ("Apagar", ButtonStyle::Destructive)],
                            )
                            .await;
                            if choice != Some(1) {
                                return;
                            }
                            match api::delete_audio(t.id.clone()).await {
                                Ok(_) => {
                                    let mut reset = t.clone();
                                    reset.status = TrackStatus::Ready;
                                    reset.progress = None;
                                    reset.liked = liked;
                                    reset.saved_by = None;
                                    seed_tracks(&[reset], true);
                                    invalidate(&["admin:"]);
                                    toast("Apagada do servidor", Tone::Success);
                                }
                                Err(err) => toast(err.message, Tone::Error),
                            }
                        });
                    },
                }
            }
            if let Some(video) = video {
                SheetItem {
                    icon: "external-link",
                    label: "Abrir no YouTube Music",
                    onclick: move |_| {
                        close_actions();
                        open_url(format!("https://music.youtube.com/watch?v={video}"));
                    },
                }
            }
        }
    }
}

pub fn open_url(url: String) {
    rt::fire(async move {
        let _ = open::that_detached(url);
    });
}

/// Baixar no computador / cancelar / remover do computador.
#[component]
fn PhoneItem(track: Track) -> Element {
    let state = use_offline_state(&track.id);
    let id = track.id.clone();
    if state.downloaded || state.downloading {
        return rsx! {
            SheetItem {
                icon: pick(state.downloading, "circle-x", "monitor"),
                label: if state.downloading { "Cancelar download no computador" } else { "Remover do computador" },
                onclick: move |_| {
                    close_actions();
                    offline::remove(&[id.clone()]);
                },
            }
        };
    }
    if track.status == TrackStatus::Unavailable {
        return rsx! {};
    }
    rsx! {
        SheetItem {
            icon: "arrow-down-to-line",
            label: "Baixar no computador",
            onclick: move |_| {
                close_actions();
                offline::download(std::slice::from_ref(&track));
            },
        }
    }
}

/// Escolher a playlist (suas) onde a música entra.
#[component]
fn PlaylistPicker(track: Track, on_back: EventHandler<()>) -> Element {
    let playlists = use_cached("playlists".into(), api::playlists);
    let mut saving = use_signal(|| None::<String>);
    let busy = saving().is_some();
    rsx! {
        div {
            div { class: "row", style: "gap:4px;padding:0 8px 8px",
                IconButton { icon: "chevron-left", size: 24.0, label: "Voltar", onclick: move |_| on_back.call(()) }
                span { class: "t-subtitle", "Adicionar à playlist" }
            }
            {match playlists.data {
                None => rsx! {
                    div { class: "row", style: "justify-content:center;margin:24px 0;color:var(--accent)", Spinner {} }
                },
                Some(list) if list.is_empty() => rsx! {
                    span { class: "t-body c-muted", style: "padding:16px 22px", "Você ainda não tem playlists." }
                },
                Some(list) => rsx! {
                    div { style: "max-height:420px;overflow-y:auto",
                        for p in list.iter().cloned() {
                            div {
                                key: "{p.id}",
                                class: if busy { "row press ps98 hov off" } else { "row press ps98 hov" },
                                style: "gap:12px;padding:8px 20px",
                                onclick: {
                                    let p = p.clone();
                                    let track_id = track.id.clone();
                                    move |_| {
                                        let p = p.clone();
                                        let track_id = track_id.clone();
                                        saving.set(Some(p.id.clone()));
                                        spawn_forever(async move {
                                            match api::add_to_playlist(p.id.clone(), track_id).await {
                                                Ok(_) => {
                                                    invalidate(&[&format!("playlist:{}", p.id), "playlists", "home", "library:"]);
                                                    toast(format!("Adicionada a “{}”", p.name), Tone::Success);
                                                    close_actions();
                                                }
                                                Err(err) => {
                                                    toast(err.message, if err.code == "already_there" { Tone::Info } else { Tone::Error });
                                                    saving.set(None);
                                                }
                                            }
                                        });
                                    }
                                },
                                Artwork { uri: p.image_small.clone().or(p.image.clone()), size: 44.0, radius: 6.0, color: p.color.clone() }
                                div { class: "flex1 col", style: "gap:3px",
                                    span { class: "t-strong l1", "{p.name}" }
                                    span { class: "t-caption c-muted", "{p.track_count} músicas" }
                                }
                                if saving().as_deref() == Some(p.id.as_str()) {
                                    div { style: "color:var(--accent)", Spinner {} }
                                }
                            }
                        }
                    }
                },
            }}
        }
    }
}

/// "Ir para o artista" numa faixa com mais de um artista ("feat"): qual deles.
#[component]
pub fn ArtistPickerSheet() -> Element {
    let Some(artists) = ARTIST_PICKER() else { return rsx! {} };
    rsx! {
        Sheet { on_close: move |_| *ARTIST_PICKER.write() = None,
            span { class: "t-subtitle sheet-title", "Ir para o artista" }
            for (i , artist) in artists.into_iter().enumerate() {
                SheetItem {
                    key: "{i}",
                    icon: "user-round",
                    label: artist.name.clone(),
                    onclick: move |_| {
                        *ARTIST_PICKER.write() = None;
                        open_track_artist(artist.clone());
                    },
                }
            }
        }
    }
}

// ── "+" do Início e da Biblioteca: criar playlist ou importar por link ──

#[component]
pub fn AddMenuSheet() -> Element {
    if !ADD_MENU() {
        return rsx! {};
    }
    rsx! {
        Sheet { on_close: move |_| *ADD_MENU.write() = false,
            SheetItem {
                icon: "list-plus",
                label: "Criar playlist",
                onclick: move |_| {
                    *ADD_MENU.write() = false;
                    *CREATE_PLAYLIST.write() = true;
                },
            }
            SheetItem {
                icon: "link",
                label: "Importar por link",
                hint: "Spotify ou YouTube Music",
                onclick: move |_| {
                    *ADD_MENU.write() = false;
                    nav::push(Route::AddPlaylist);
                },
            }
        }
    }
}

#[component]
pub fn CreatePlaylistSheet() -> Element {
    if !CREATE_PLAYLIST() {
        return rsx! {};
    }
    rsx! {
        Sheet { on_close: move |_| *CREATE_PLAYLIST.write() = false, CreatePlaylistBody {} }
    }
}

#[component]
fn CreatePlaylistBody() -> Element {
    let mut name = use_signal(String::new);
    let mut icon = use_signal(|| DEFAULT_PLAYLIST_ICON.to_string());
    let create = move || {
        let n = name.peek().trim().to_string();
        if n.is_empty() {
            return;
        }
        let i = icon.peek().clone();
        *CREATE_PLAYLIST.write() = false;
        spawn_forever(async move {
            match with_name_conflict(|choice| api::create_playlist(n.clone(), i.clone(), choice)).await {
                Ok(Some(created)) => {
                    invalidate(&["home", "playlists"]);
                    nav::open_playlist(created.base.id.clone(), created.base.name.clone());
                }
                Ok(None) => {}
                Err(err) => toast(err.message, Tone::Error),
            }
        });
    };
    rsx! {
        div { class: "sbody",
            span { class: "t-title", "Criar playlist" }
            input {
                id: "create-playlist-name",
                class: "input",
                value: "{name}",
                placeholder: "Nome da playlist",
                maxlength: "100",
                oninput: move |e: FormEvent| name.set(e.value()),
                onkeydown: move |e: KeyboardEvent| {
                    if e.key() == Key::Enter {
                        create();
                    }
                },
                onmounted: move |_| bridge::focus("create-playlist-name", false),
            }
            div { class: "icons",
                for (key , lucide) in PLAYLIST_ICONS {
                    div {
                        key: "{key}",
                        class: if icon() == key { "icell sel press" } else { "icell press" },
                        title: key,
                        onclick: move |_| icon.set(key.to_string()),
                        Icon {
                            name: lucide,
                            size: 24.0,
                            color: if icon() == key { "var(--accent)" } else { "#7c8580" },
                            fill: if icon() == key { "var(--accent)" } else { "#7c8580" },
                            stroke: 1.4,
                        }
                    }
                }
            }
            Button { title: "Criar", disabled: name().trim().is_empty(), onclick: move |_| create() }
        }
    }
}

/// Pergunta de nome: "já existe — renomear ou manter?" e também "Renomear playlist".
#[component]
pub fn NamePromptSheet() -> Element {
    let Some(prompt) = NAME_PROMPT() else { return rsx! {} };
    rsx! {
        Sheet { on_close: move |_| answer_name(None),
            NamePromptBody { key: "{prompt.id}", prompt: prompt.clone() }
        }
    }
}

#[component]
fn NamePromptBody(prompt: NamePrompt) -> Element {
    let mut value = use_signal(|| prompt.initial.clone());
    let confirm = move || {
        let v = value.peek().trim().to_string();
        if !v.is_empty() {
            answer_name(Some(NameAnswer::Name(v)));
        }
    };
    rsx! {
        div { class: "sbody",
            span { class: "t-title", "{prompt.title}" }
            input {
                id: "name-prompt",
                class: "input",
                value: "{value}",
                maxlength: "100",
                oninput: move |e: FormEvent| value.set(e.value()),
                onkeydown: move |e: KeyboardEvent| {
                    if e.key() == Key::Enter {
                        confirm();
                    }
                },
                onmounted: move |_| bridge::focus("name-prompt", true),
            }
            Button { title: prompt.confirm_label.clone(), disabled: value().trim().is_empty(), onclick: move |_| confirm() }
            if let Some(keep) = prompt.keep_label.clone() {
                Button { title: keep, variant: "secondary", onclick: move |_| answer_name(Some(NameAnswer::Keep)) }
            }
        }
    }
}

// ── diálogo e avisos ──

#[component]
pub fn AlertHost() -> Element {
    let Some(spec) = ALERT() else { return rsx! {} };
    rsx! {
        div { class: "overlay", key: "{spec.id}",
            div { class: "backdrop", onclick: move |_| answer_alert(None) }
            div { class: "dialog",
                span { class: "t-subtitle", "{spec.title}" }
                if let Some(message) = spec.message.clone() {
                    span { class: "t-body c-muted", "{message}" }
                }
                div { class: "dialog-buttons",
                    for (i , (label , style)) in spec.buttons.iter().cloned().enumerate() {
                        div {
                            key: "{i}",
                            class: match style {
                                ButtonStyle::Cancel => "dbtn cancel",
                                ButtonStyle::Destructive => "dbtn destructive",
                                ButtonStyle::Default => "dbtn",
                            },
                            onclick: move |_| answer_alert(Some(i)),
                            "{label}"
                        }
                    }
                }
            }
        }
    }
}

#[component]
pub fn ToastHost() -> Element {
    let has_active = use_has_active();
    let mut shown = use_signal(|| None::<Toast>);
    let mut leaving = use_signal(|| false);
    use_effect(move || {
        let Some(current) = TOAST() else { return };
        shown.set(Some(current.clone()));
        leaving.set(false);
        let id = current.id;
        spawn(async move {
            rt::sleep(if current.tone == Tone::Error { 4200 } else { 2600 }).await;
            if TOAST.peek().as_ref().map(|t| t.id) != Some(id) {
                return;
            }
            leaving.set(true);
            rt::sleep(200).await;
            // só este aviso pode se dispensar: um aviso novo que chegou no meio fica
            if TOAST.peek().as_ref().map(|t| t.id) == Some(id) {
                *TOAST.write() = None;
                shown.set(None);
            }
        });
    });
    let Some(toast) = shown() else { return rsx! {} };
    let (icon, color) = match toast.tone {
        Tone::Success => ("circle-check", "var(--accent)"),
        Tone::Error => ("circle-alert", "var(--danger)"),
        Tone::Info => ("info", TEXT),
    };
    let bottom = TAB_BAR_HEIGHT + if has_active() { MINI_PLAYER_HEIGHT } else { 0.0 } + 12.0;
    rsx! {
        div {
            key: "{toast.id}",
            class: if leaving() { "toast out" } else { "toast" },
            style: "bottom:{bottom}px",
            Icon { name: icon, size: 18.0, color }
            span { class: "t-label flex1", "{toast.message}" }
        }
    }
}

/// Mostra um token recém-gerado (única vez) com botão de copiar.
#[component]
pub fn TokenReveal(name: String, token: String, on_done: EventHandler<()>) -> Element {
    let mut copied = use_signal(|| false);
    let t = token.clone();
    rsx! {
        div { class: "col", style: "gap:14px",
            span { class: "t-title", "Acesso de {format::capitalize(&name)}" }
            div { class: "token-box selectable",
                span { class: "t-body selectable", "{token}" }
            }
            span { class: "t-caption c-warning", "Esse token só aparece agora." }
            Button {
                title: if copied() { "Copiado" } else { "Copiar" },
                icon: pick(copied(), "check", "copy"),
                onclick: move |_| {
                    bridge::copy(&format!("Seu acesso ao Escutify:\n{t}"));
                    copied.set(true);
                    toast("Token copiado", Tone::Success);
                },
            }
            Button { title: "Pronto", variant: "secondary", onclick: move |_| on_done.call(()) }
        }
    }
}


/// Aviso de versão nova do app, com o botão Atualizar.
#[component]
pub fn UpdateBanner(#[props(into)] style: Option<String>) -> Element {
    let state = UPDATE();
    let Some(version) = state.available.clone() else { return rsx! {} };
    let label = match state.phase {
        Phase::Downloading => match state.progress {
            Some(p) => format!("Baixando {}%", (p * 100.0).round() as i64),
            None => "Baixando…".to_string(),
        },
        Phase::Restarting => "Reabrindo…".to_string(),
        Phase::Idle => "Atualizar".to_string(),
    };
    rsx! {
        div { class: "update-card", style: style.unwrap_or_default(),
            Icon { name: "download", size: 20.0, color: "var(--accent)" }
            span { class: "t-label flex1", "Nova versão {version}" }
            Button { title: label, compact: true, disabled: state.phase != Phase::Idle, onclick: move |_| update::start() }
        }
    }
}
