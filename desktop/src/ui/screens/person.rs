use std::rc::Rc;

use dioxus::prelude::*;

use crate::api::{self, Person, PersonDetail, Playlist, Track};
use crate::format::{ago, bytes, capitalize};
use crate::live::seed_tracks;
use crate::nav::{self, PlaylistParams, Route};
use crate::player::{self, use_active_id, use_is_playing, PlaySource, SourceKind};
use crate::resources::{self, invalidate, use_cached, use_on_data};
use crate::theme::{DANGER, TEXT_MUTED};
use crate::ui::kit::*;
use crate::ui::overlays::{confirm_remove_playlist, freed_message, TokenReveal};
use crate::ui::rows::{PlaylistRow, TrackRow};
use crate::ui::sheet::Sheet;
use crate::uistate::{alert, open_track_actions, toast, ButtonStyle, Tone};

/// O que uma pessoa ouve e salvou. Só o admin vê, e só por aqui (Ajustes → Acessos).
#[component]
pub fn PersonScreen(name: String) -> Element {
    let key = format!("admin:person:{name}");
    let fetch_name = name.clone();
    let detail = use_cached(key.clone(), move || api::person(fetch_name.clone()));
    use_on_data(&detail.data, |d: &PersonDetail| {
        let mut all = d.saved_tracks.clone();
        all.extend(d.recent_tracks.iter().cloned());
        seed_tracks(&all, false);
    });
    let people = use_cached("admin:people".into(), api::people);
    let summary: Option<Person> = people.data.as_ref().and_then(|list| list.iter().find(|p| p.name == name).cloned());
    let active_id = use_active_id()();
    let playing = use_is_playing()();
    let mut new_token = use_signal(|| None::<String>);
    // admin e tokens do .env não mudam pelo app
    let editable = summary.as_ref().is_some_and(|s| s.role != "admin");
    let title = capitalize(&name);

    let refresh_all = {
        let key = key.clone();
        move || {
            resources::load(&key, true);
            invalidate(&["admin:people"]);
        }
    };

    let regenerate = {
        let (name, refresh_all) = (name.clone(), refresh_all.clone());
        move |_: MouseEvent| {
            let (name, refresh_all) = (name.clone(), refresh_all.clone());
            spawn(async move {
                let choice = alert(
                    "Gerar novo token?",
                    Some("Os tokens atuais param de funcionar na hora.".into()),
                    &[("Cancelar", ButtonStyle::Cancel), ("Gerar", ButtonStyle::Default)],
                )
                .await;
                if choice != Some(1) {
                    return;
                }
                match api::regenerate_access(name).await {
                    Ok(created) => {
                        new_token.set(Some(created.token));
                        refresh_all();
                    }
                    Err(err) => toast(err.message, Tone::Error),
                }
            });
        }
    };

    let delete_person = {
        let name = name.clone();
        move |_: MouseEvent| {
            let name = name.clone();
            spawn_forever(async move {
                let choice = alert(
                    format!("Apagar {}?", capitalize(&name)),
                    Some("Tokens, playlists, curtidas e histórico somem.".into()),
                    &[("Cancelar", ButtonStyle::Cancel), ("Manter músicas", ButtonStyle::Default), ("Apagar tudo", ButtonStyle::Destructive)],
                )
                .await;
                let media = match choice {
                    Some(1) => "keep",
                    Some(2) => "delete",
                    _ => return,
                };
                match api::delete_person(name.clone(), media).await {
                    Ok(freed) => {
                        invalidate(&["admin:people"]);
                        toast(freed_message(&format!("{} apagado", capitalize(&name)), &freed), Tone::Success);
                        nav::back();
                    }
                    Err(err) => toast(err.message, Tone::Error),
                }
            });
        }
    };

    let data = detail.data.clone();
    let saved: Rc<Vec<Track>> = Rc::new(data.as_ref().map(|d| d.saved_tracks.clone()).unwrap_or_default());
    let recent: Rc<Vec<Track>> = Rc::new(data.as_ref().map(|d| d.recent_tracks.clone()).unwrap_or_default());
    let saved_source = PlaySource::new(SourceKind::Single, None, format!("Salvas por {title}"));
    let recent_source = PlaySource::new(SourceKind::Single, None, format!("Tocadas por {title}"));
    let stat = |v: Option<String>| v.unwrap_or_else(|| "…".into());
    let nothing = data.as_ref().is_some_and(|d| d.playlists.is_empty() && d.saved_tracks.is_empty() && d.recent_tracks.is_empty());

    let track_rows = |list: Rc<Vec<Track>>, source: PlaySource, prefix: &'static str| {
        let more = saved_source.clone();
        rsx! {
            for track in list.iter().cloned() {
                TrackRow {
                    key: "{prefix}{track.id}",
                    active: active_id.as_deref() == Some(track.id.as_str()),
                    playing: playing && active_id.as_deref() == Some(track.id.as_str()),
                    track: track.clone(),
                    on_press: {
                        let (list, source) = (list.clone(), source.clone());
                        move |t: Track| {
                            let index = list.iter().position(|x| x.id == t.id).unwrap_or(0);
                            player::play_tracks(&list, index, source.clone(), None);
                        }
                    },
                    on_more: {
                        let more = more.clone();
                        move |t: Track| open_track_actions(t, more.clone())
                    },
                }
            }
        }
    };

    rsx! {
        TopBar { title: title.clone() }
        div { class: "scroll", style: "padding-bottom:24px",
            div { class: "stats",
                Stat { label: "Espaço", value: stat(summary.as_ref().map(|s| bytes(s.bytes))) }
                Stat { label: "Salvas", value: stat(summary.as_ref().map(|s| s.files.to_string())) }
                Stat { label: "Playlists", value: stat(data.as_ref().map(|d| d.playlists.len().to_string())) }
                Stat { label: "Curtidas", value: stat(summary.as_ref().map(|s| s.likes.to_string())) }
            }

            if editable {
                div { class: "pactions",
                    Button { title: "Novo token", icon: "refresh-cw", variant: "secondary", compact: true, onclick: regenerate }
                    Button { title: "Apagar usuário", icon: "user-x", variant: "danger", compact: true, onclick: delete_person }
                }
            }

            if let Some(d) = data.clone() {
                if !d.tokens.is_empty() {
                    div { class: "psection",
                        span { class: "t-overline c-muted", "Tokens" }
                        for token in d.tokens.iter().cloned() {
                            div { key: "{token.id}", class: "token-row",
                                Icon { name: "key-round", size: 18.0, color: TEXT_MUTED }
                                div { class: "flex1 col", style: "gap:2px",
                                    span { class: "t-label", "…{token.hint}" }
                                    span { class: "t-caption c-muted", "criado {ago(Some(token.created_at))} · usado {ago(token.last_used_at)}" }
                                }
                                IconButton {
                                    icon: "trash-2",
                                    size: 19.0,
                                    color: DANGER,
                                    label: "Revogar",
                                    onclick: {
                                        let refresh_all = refresh_all.clone();
                                        move |_| {
                                            let (id, hint, refresh_all) = (token.id, token.hint.clone(), refresh_all.clone());
                                            spawn(async move {
                                                let choice = alert(
                                                    "Revogar acesso?",
                                                    Some(format!("O token …{hint} para de funcionar na hora.")),
                                                    &[("Cancelar", ButtonStyle::Cancel), ("Revogar", ButtonStyle::Destructive)],
                                                )
                                                .await;
                                                if choice != Some(1) {
                                                    return;
                                                }
                                                match api::revoke_access(id).await {
                                                    Ok(()) => {
                                                        toast("Acesso revogado", Tone::Success);
                                                        refresh_all();
                                                    }
                                                    Err(err) => toast(err.message, Tone::Error),
                                                }
                                            });
                                        }
                                    },
                                }
                            }
                        }
                    }
                }

                if !d.playlists.is_empty() {
                    div { class: "psection",
                        span { class: "t-overline c-muted", "Playlists" }
                        for p in d.playlists.iter().cloned() {
                            PersonPlaylistLine {
                                key: "{p.id}",
                                playlist: p.clone(),
                                person: name.clone(),
                                on_refresh: {
                                    let refresh_all = refresh_all.clone();
                                    move |_| refresh_all()
                                },
                            }
                        }
                    }
                }
            }

            if !saved.is_empty() {
                div { class: "psection",
                    span { class: "t-overline c-muted", "Salvas no servidor" }
                    {track_rows(saved.clone(), saved_source.clone(), "s-")}
                }
            }
            if !recent.is_empty() {
                div { class: "psection",
                    span { class: "t-overline c-muted", "Tocadas recentemente" }
                    {track_rows(recent.clone(), recent_source.clone(), "r-")}
                }
            }
            if nothing {
                span { class: "t-body c-muted center", style: "margin-top:40px", "Ainda não ouviu nada." }
            }
        }
        if let Some(token) = new_token() {
            Sheet { on_close: move |_| new_token.set(None),
                div { class: "sbody",
                    TokenReveal { name: name.clone(), token, on_done: move |_| new_token.set(None) }
                }
            }
        }
    }
}

#[component]
fn PersonPlaylistLine(playlist: Playlist, person: String, on_refresh: EventHandler<()>) -> Element {
    let open = playlist.clone();
    let remove = playlist.clone();
    rsx! {
        div { class: "pl-line",
            div { class: "flex1",
                PlaylistRow {
                    playlist: playlist.clone(),
                    onclick: move |_| {
                        nav::push(Route::PersonPlaylist(PlaylistParams {
                            id: open.id.clone(),
                            name: Some(open.name.clone()),
                            color: open.color.clone(),
                            image: open.image.clone(),
                        }))
                    },
                }
            }
            IconButton {
                icon: "trash-2",
                size: 19.0,
                color: TEXT_MUTED,
                label: "Remover playlist",
                onclick: move |_| {
                    let (person, playlist, on_refresh) = (person.clone(), remove.clone(), on_refresh);
                    spawn(async move {
                        let Some(audio) = confirm_remove_playlist(&playlist.name, true).await else { return };
                        match api::delete_person_playlist(person, playlist.id.clone(), audio).await {
                            Ok(freed) => {
                                toast(freed_message("Playlist removida", &freed), Tone::Success);
                                on_refresh.call(());
                            }
                            Err(err) => toast(err.message, Tone::Error),
                        }
                    });
                },
            }
        }
    }
}

#[component]
fn Stat(label: &'static str, value: String) -> Element {
    rsx! {
        div { class: "stat",
            span { class: "t-title", "{value}" }
            span { class: "t-caption c-muted", "{label}" }
        }
    }
}
