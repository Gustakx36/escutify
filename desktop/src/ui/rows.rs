//! Linhas e cartões das listas (faixa, playlist), curtir, origem do áudio, progresso.

use dioxus::prelude::*;

use crate::api::{Playlist, Track, TrackStatus};
use crate::format;
use crate::live::{self, set_liked, use_live, use_playlist_live, PlaylistLive};
use crate::nav::{self, Route};
use crate::offline::{use_offline_count, use_offline_cover, use_offline_state};
use crate::player::{self, PlaySource, SourceKind};
use crate::resources::invalidate;
use crate::theme::{TEXT, TEXT_MUTED, WARNING};
use crate::ui::kit::*;
use crate::uistate::{go_to_artist, toast, Tone, ARTISTS_SUPPORTED};
use crate::rt;

#[component]
pub fn TrackRow(
    track: Track,
    #[props(default)] active: bool,
    #[props(default)] playing: bool,
    /// posição na lista ("Populares" do artista)
    number: Option<usize>,
    on_press: EventHandler<Track>,
    on_more: EventHandler<Track>,
    /// de onde veio (arrastar para a direita põe na fila com essa origem)
    source: Option<PlaySource>,
) -> Element {
    let live = use_live(&track);
    let local_cover = use_offline_cover(&track.id);
    let unavailable = live.status == TrackStatus::Unavailable;
    let (t1, t2, t3, t4) = (track.clone(), track.clone(), track.clone(), track.clone());
    let duration = format::duration(track.duration_ms);
    // arrastar a linha para a direita (gesto na página, bridge.rs): entra no fim da fila
    let queue = move |_| {
        let source = source.clone().unwrap_or_else(|| PlaySource::new(SourceKind::Single, None, t4.title.clone()));
        player::add_to_queue(&t4, &source);
        toast("Adicionada à fila", Tone::Success);
    };
    rsx! {
        div { class: if unavailable { "swipe-off" } else { "swipe" },
        if !unavailable {
            div { class: "swipe-under",
                Icon { name: "list-end", size: 24.0, color: "currentColor", stroke: 2.2 }
            }
            button { class: "swipe-act", tabindex: "-1", onclick: queue }
        }
        div {
            class: "trow press ps98 hov",
            // sem versão encontrada no YouTube: tocar abre a escolha de versão
            onclick: move |_| {
                if unavailable {
                    nav::push(Route::ChooseVersion(Box::new(t1.clone())));
                } else {
                    on_press.call(t1.clone());
                }
            },
            oncontextmenu: move |e: MouseEvent| {
                e.prevent_default();
                on_more.call(t2.clone());
            },
            if let Some(n) = number {
                span { class: if active { "t-strong trow-num c-accent" } else { "t-strong trow-num c-muted" }, "{n}" }
            }
            Artwork {
                uri: local_cover.or(track.image_small.clone()).or(track.image.clone()),
                size: 50.0,
                radius: 6.0,
                color: track.color.clone(),
            }
            div { class: "trow-text",
                div { class: "line7",
                    if active {
                        Equalizer { playing, size: 12.0 }
                    }
                    span { class: if active { "t-strong l1 shrink c-accent" } else { "t-strong l1 shrink" }, "{track.title}" }
                }
                div { class: "line6",
                    if unavailable {
                        Icon { name: "triangle-alert", size: 14.0, color: WARNING, stroke: 2.2 }
                    }
                    PhoneBadge { track_id: track.id.clone() }
                    if track.explicit {
                        ExplicitTag {}
                    }
                    span { class: "t-caption c-muted l1 shrink",
                        ArtistName { track: track.clone() }
                    }
                }
            }
            span { class: "t-caption c-faint", "{duration}" }
            IconButton { icon: "ellipsis-vertical", size: 18.0, color: TEXT_MUTED, label: "Mais", onclick: move |_| on_more.call(t3.clone()) }
            ServerShade { status: live.status, progress: live.progress }
        }
        }
    }
}

/// Nome do artista que abre a página dele (com mais de um, pergunta qual). Servidor
/// antigo, sem as rotas de artista: só o texto.
#[component]
pub fn ArtistName(track: Track) -> Element {
    if !ARTISTS_SUPPORTED() || track.artist.trim().is_empty() {
        return rsx! { "{track.artist}" };
    }
    let label = track.artist.clone();
    rsx! {
        span {
            class: "alink",
            onclick: move |e: MouseEvent| {
                e.stop_propagation();
                go_to_artist(&track);
            },
            "{label}"
        }
    }
}

#[component]
pub fn LikeButton(track: Track, #[props(default = 24.0)] size: f64) -> Element {
    let liked = use_live(&track).liked;
    rsx! {
        IconButton {
            icon: "heart",
            size,
            color: if liked { "var(--accent)" } else { TEXT },
            fill: if liked { "var(--accent)" } else { "none" },
            label: if liked { "Descurtir" } else { "Curtir" },
            onclick: move |_| {
                let track = track.clone();
                spawn_forever(async move {
                    match set_liked(&track, !liked).await {
                        Ok(()) => {
                            toast(if liked { "Removida das curtidas" } else { "Adicionada às curtidas" }, Tone::Success);
                            invalidate(&["liked", "home"]);
                        }
                        Err(_) => toast("Não consegui salvar a curtida.", Tone::Error),
                    }
                });
            },
        }
    }
}

/// De onde vem o áudio da faixa tocando: do computador, do storagebox ou streaming+salvando.
#[component]
pub fn SourceChip(track: Track) -> Element {
    let live = use_live(&track);
    let phone = use_offline_state(&track.id);
    let (icon, label, color, bg) = if phone.downloaded {
        ("monitor", "Tocando do computador".to_string(), "var(--accent)", "rgba(var(--accent-rgb),0.12)")
    } else {
        match live.status {
            TrackStatus::Cached => ("hard-drive", "Tocando do seu servidor".into(), "var(--accent)", "rgba(var(--accent-rgb),0.12)"),
            TrackStatus::Downloading => (
                "cloud-download",
                match live.progress {
                    Some(p) => format!("Streaming · salvando {}%", (p * 100.0).round() as i64),
                    None => "Streaming · salvando…".into(),
                },
                "var(--accent)",
                "rgba(var(--accent-rgb),0.12)",
            ),
            TrackStatus::Pending => ("search", "Procurando no YouTube…".into(), TEXT_MUTED, "rgba(255,255,255,0.12)"),
            TrackStatus::Unavailable => ("triangle-alert", "Música não encontrada".into(), WARNING, "rgba(255,193,69,0.12)"),
            TrackStatus::Ready => ("cloud-download", "Streaming · vai ficar salva no servidor".into(), TEXT_MUTED, "rgba(255,255,255,0.12)"),
        }
    };
    rsx! {
        div { class: "chip-src", style: "background:{bg}",
            Icon { name: icon, size: 13.0, color, stroke: 2.4 }
            span { class: "t-label", style: "color:{color}", "{label}" }
        }
    }
}

/// Atalho compacto da grade do Início (estilo "8 atalhos" do Spotify).
#[component]
pub fn PlaylistTile(#[props(into)] title: String, cover: Element, onclick: EventHandler<()>) -> Element {
    rsx! {
        div { class: "tile press ps97", onclick: move |_| onclick.call(()),
            {cover}
            span { class: "t-label l2", "{title}" }
        }
    }
}

/// Cartão grande das listas horizontais.
#[component]
pub fn PlaylistCard(playlist: Playlist, onclick: EventHandler<()>, #[props(default = 148.0)] width: f64) -> Element {
    rsx! {
        div { class: "pcard press", style: "width:{width}px", onclick: move |_| onclick.call(()),
            PlaylistCover { playlist: playlist.clone(), size: width, radius: 10.0 }
            span { class: "t-label l1 card-title", "{playlist.name}" }
            SavedLine { playlist: playlist.clone() }
        }
    }
}

/// "71 músicas" — e, só enquanto o servidor baixa, "Salvando 12/71".
#[component]
pub fn SavedLine(playlist: Playlist) -> Element {
    let live = use_playlist_live(&playlist.id, playlist.cached_count);
    if live.queued > 0 {
        return rsx! {
            span { class: "t-caption c-accent l1", "Salvando {live.cached}/{playlist.track_count}" }
        };
    }
    let count = format::plural(playlist.track_count, "música", "músicas");
    rsx! {
        span { class: "t-caption c-muted l1", "{count}" }
    }
}

pub struct Saved {
    pub server: bool,
    pub phone: bool,
}

/// Todas as músicas que dá para salvar estão no servidor / no computador.
pub fn use_playlist_saved(playlist: &Playlist) -> Saved {
    let ids = playlist.available_ids.clone().unwrap_or_default();
    let n = ids.len();
    let live = use_playlist_live(&playlist.id, playlist.cached_count);
    let on_phone = use_offline_count(ids);
    Saved { server: n > 0 && live.cached as usize >= n, phone: n > 0 && on_phone() >= n }
}

/// Canto da linha: ⤓ se está toda no computador; senão ☁ se está toda no servidor.
#[component]
fn SavedMark(playlist: Playlist) -> Element {
    let saved = use_playlist_saved(&playlist);
    if saved.phone {
        return rsx! { Icon { name: "arrow-down-to-line", size: 22.0, color: "var(--accent)" } };
    }
    if saved.server {
        return rsx! { Icon { name: "cloud-download", size: 22.0, color: "var(--accent)" } };
    }
    rsx! {}
}

/// Linha da Biblioteca.
#[component]
pub fn PlaylistRow(playlist: Playlist, onclick: EventHandler<()>, on_long_press: Option<EventHandler<()>>) -> Element {
    let owner = playlist.owner.as_ref().map(|o| format!(" · {o}")).unwrap_or_default();
    let count = format::plural(playlist.track_count, "música", "músicas");
    rsx! {
        div {
            class: "lrow press ps98 hov",
            onclick: move |_| onclick.call(()),
            oncontextmenu: move |e: MouseEvent| {
                e.prevent_default();
                if let Some(handler) = on_long_press {
                    handler.call(());
                }
            },
            PlaylistCover { playlist: playlist.clone(), size: 60.0, radius: 6.0 }
            div { class: "lrow-text",
                span { class: "t-strong l1", "{playlist.name}" }
                span { class: "t-caption c-muted l1", "Playlist{owner} · {count}" }
            }
            DownloadRing {
                playlist: playlist.clone(),
                idle: rsx! { SavedMark { playlist: playlist.clone() } },
            }
        }
    }
}

// ── progresso do "salvar tudo" (só existe enquanto baixa) ──

#[derive(Clone, Copy, PartialEq)]
enum Phase {
    Hidden,
    Active,
    /// terminou: ✓ rápido e some
    Done,
    /// você parou: some sem ✓
    Stopped,
}

fn use_phase(playlist: &Playlist) -> (PlaylistLive, Phase) {
    let live = use_playlist_live(&playlist.id, playlist.cached_count);
    let id = playlist.id.clone();
    let state = use_memo(move || {
        let entry = live::PLAYLISTS.read().get(&id).copied().unwrap_or_default();
        (entry.queued > 0, entry.stopped)
    });
    let mut phase = use_signal(|| if live.queued > 0 { Phase::Active } else { Phase::Hidden });
    let mut was_active = use_signal(|| live.queued > 0);
    let mut generation = use_signal(|| 0u64);
    use_effect(move || {
        let (active, stopped) = state();
        let was = *was_active.peek();
        if active {
            phase.set(Phase::Active);
        } else if was {
            let next = if stopped { Phase::Stopped } else { Phase::Done };
            phase.set(next);
            let mine = *generation.peek() + 1;
            generation.set(mine);
            spawn(async move {
                rt::sleep(if next == Phase::Done { 1560 } else { 260 }).await;
                if *generation.peek() == mine {
                    phase.set(Phase::Hidden);
                }
            });
        }
        was_active.set(active);
    });
    (live, phase())
}

/// Anel com % (linhas da Biblioteca). Sem download rolando, mostra `idle` no lugar.
#[component]
pub fn DownloadRing(playlist: Playlist, #[props(default = 30.0)] size: f64, idle: Element) -> Element {
    let (live, phase) = use_phase(&playlist);
    let ratio = if playlist.track_count > 0 { live.cached as f64 / playlist.track_count as f64 } else { 0.0 };
    match phase {
        Phase::Hidden => rsx! {
            div { class: "ring", style: "width:{size}px;height:{size}px", {idle} }
        },
        Phase::Done => rsx! {
            div { class: "ring fadeout", style: "width:{size}px;height:{size}px",
                CheckBadge { size, scale: 0.55, stroke: 3.2, class: "pop" }
            }
        },
        Phase::Active | Phase::Stopped => rsx! {
            div {
                class: if phase == Phase::Stopped { "ring fadeout now" } else { "ring" },
                style: "width:{size}px;height:{size}px",
                ProgressRing { size, progress: Some(ratio), track: "rgba(var(--accent-rgb),0.14)", stroke: 3.0 }
                span { class: "t-overline pct", style: "font-size:{size * 0.3}px", "{(ratio * 100.0).round() as i64}" }
            }
        },
    }
}

/// Barra "Salvando 12 de 71" (tela da playlist).
#[component]
pub fn DownloadBar(playlist: Playlist) -> Element {
    let (live, phase) = use_phase(&playlist);
    let ratio = if playlist.track_count > 0 { live.cached as f64 / playlist.track_count as f64 } else { 0.0 };
    match phase {
        Phase::Hidden => rsx! {},
        Phase::Done => rsx! {
            div { class: "dlbar fadeout",
                div { class: "done-line pop",
                    CheckBadge { size: 16.0, scale: 0.69 }
                    span { class: "t-caption c-accent", "Salvo no servidor" }
                }
            }
        },
        Phase::Active | Phase::Stopped => rsx! {
            div { class: if phase == Phase::Stopped { "dlbar fadeout now" } else { "dlbar" },
                span { class: "t-caption c-accent", "Salvando {live.cached} de {playlist.track_count}" }
                div { class: "dlbar-track",
                    div { class: "dlbar-fill", style: "width:{ratio * 100.0}%" }
                }
            }
        },
    }
}

/// Volume do player (desktop): ícone + slider, persistido nos ajustes.
#[component]
pub fn VolumeControl() -> Element {
    use crate::settings::{self, SETTINGS};
    use crate::theme::TEXT_MUTED;
    use crate::ui::kit::{IconButton, pick};

    let volume = SETTINGS.read().volume;
    let mut before_mute = use_signal(|| volume.max(0.5));
    let icon = if volume <= 0.001 {
        "volume-x"
    } else if volume < 0.34 {
        "volume"
    } else if volume < 0.67 {
        "volume-1"
    } else {
        "volume-2"
    };
    let value = (volume.clamp(0.0, 1.0) * 1000.0).round();
    rsx! {
        div { class: "np-vol",
            IconButton {
                icon,
                size: 21.0,
                color: TEXT_MUTED,
                label: pick(volume <= 0.001, "Ativar som", "Silenciar"),
                onclick: move |_| {
                    let v = SETTINGS.read().volume;
                    if v <= 0.001 {
                        settings::set_volume(before_mute().max(0.05));
                    } else {
                        before_mute.set(v);
                        settings::set_volume(0.0);
                    }
                },
            }
            div {
                class: "vol-slider seek",
                style: "--pos:{volume.clamp(0.0, 1.0) * 100.0}%;--buf:100%",
                input {
                    r#type: "range",
                    min: "0",
                    max: "1000",
                    step: "1",
                    value: "{value}",
                    oninput: move |e: FormEvent| {
                        if let Ok(v) = e.value().parse::<f64>() {
                            settings::set_volume(v / 1000.0);
                        }
                    },
                }
            }
        }
    }
}

/// Barra de progresso arrastável. Enquanto arrasta, mostra o tempo de destino.
#[component]
pub fn SeekBar(position: f64, duration: f64, buffered: f64, on_seek: EventHandler<f64>) -> Element {
    let mut drag = use_signal(|| None::<f64>);
    let mut generation = use_signal(|| 0u64);
    let clamp = |v: f64| v.clamp(0.0, 1.0);
    let ratio = drag().unwrap_or(if duration > 0.0 { clamp(position / duration) } else { 0.0 });
    let buffered_ratio = if duration > 0.0 { clamp(buffered / duration) } else { 0.0 };
    let shown = drag().map(|d| d * duration).unwrap_or(position);
    let value = (ratio * 1000.0).round();
    rsx! {
        div {
            class: if drag().is_some() { "seek drag" } else { "seek" },
            style: "--pos:{ratio * 100.0}%;--buf:{buffered_ratio.max(ratio) * 100.0}%",
            input {
                r#type: "range",
                min: "0",
                max: "1000",
                step: "1",
                value: "{value}",
                disabled: duration <= 0.0,
                oninput: move |e: FormEvent| {
                    if let Ok(v) = e.value().parse::<f64>() {
                        drag.set(Some(v / 1000.0));
                    }
                },
                onchange: move |e: FormEvent| {
                    if let Ok(v) = e.value().parse::<f64>() {
                        on_seek.call(v / 1000.0 * duration);
                        drag.set(Some(v / 1000.0));
                        let mine = *generation.peek() + 1;
                        generation.set(mine);
                        // segura o polegar no destino até o player alcançar
                        spawn(async move {
                            rt::sleep(900).await;
                            if *generation.peek() == mine {
                                drag.set(None);
                            }
                        });
                    }
                },
            }
            div { class: "seek-times",
                span { class: "t-caption c-muted", "{format::time(shown)}" }
                span { class: "t-caption c-muted", "-{format::time((duration - shown).max(0.0))}" }
            }
        }
    }
}
