use dioxus::prelude::*;

use crate::api::{self, Track};
use crate::format::plural;
use crate::live::seed_tracks;
use crate::player::{PlaySource, SourceKind};
use crate::resources::{use_cached, use_derived, use_on_data};
use crate::settings::SETTINGS;
use crate::ui::collection::Collection;
use crate::ui::kit::*;
use crate::ui::Shared;

fn tracks_of(data: &Option<std::rc::Rc<Vec<Track>>>) -> Shared<Vec<Track>> {
    Shared::new(data.as_deref().cloned().unwrap_or_default())
}

#[component]
pub fn LikedScreen() -> Element {
    let (user, deep) = {
        let s = SETTINGS.read();
        (s.user.clone(), s.accent().deep)
    };
    let liked = use_cached("liked".into(), api::likes);
    use_on_data(&liked.data, |list: &Vec<Track>| seed_tracks(list, false));
    let tracks = use_derived(&liked.data, |list: &Vec<Track>| list.clone()).unwrap_or_else(|| tracks_of(&None));
    let meta = format!("{}{}", if user.is_empty() { String::new() } else { format!("{user} · ") }, plural(tracks.len() as i64, "música", "músicas"));
    let loaded = liked.data.is_some();
    rsx! {
        Collection {
            source: PlaySource::new(SourceKind::Liked, Some("liked"), "Músicas curtidas"),
            title: "Músicas curtidas",
            color: deep.to_string(),
            cover: rsx! { LikedCover { size: 232.0, radius: 12.0, css: "var(--cover)" } },
            tracks,
            meta: rsx! { span { class: "t-caption c-muted", "{meta}" } },
            empty: if loaded { Some(rsx! { EmptyState { icon: "heart", title: "Nada curtido ainda", message: "Toque no coração de uma música para ela aparecer aqui." } }) } else { None },
        }
    }
}

/// As 20 últimas tocadas que não estão em nenhuma playlist sua nem nas curtidas.
#[component]
pub fn LastPlayedScreen() -> Element {
    let last = use_cached("last-played".into(), api::last_played);
    use_on_data(&last.data, |list: &Vec<Track>| seed_tracks(list, false));
    let tracks = use_derived(&last.data, |list: &Vec<Track>| list.clone()).unwrap_or_else(|| tracks_of(&None));
    let loaded = last.data.is_some();
    rsx! {
        Collection {
            source: PlaySource::new(SourceKind::Recent, Some("last-played"), "Últimas tocadas"),
            title: "Últimas tocadas",
            color: "#26302c".to_string(),
            cover: rsx! { LastPlayedCover { size: 232.0, radius: 12.0, css: "var(--cover)" } },
            tracks,
            meta: rsx! { span { class: "t-caption c-muted", "Fora das suas playlists · ficam as 20 mais recentes" } },
            empty: if loaded { Some(rsx! { EmptyState { icon: "history", title: "Nada por aqui", message: "Músicas tocadas fora das playlists aparecem aqui." } }) } else { None },
        }
    }
}
