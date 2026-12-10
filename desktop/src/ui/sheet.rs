//! Folha que sobe de baixo, com fundo escurecido (Esc ou clique fora fecha).

use std::cell::RefCell;

use dioxus::prelude::*;

use crate::rt;
use crate::theme::TEXT;
use crate::ui::kit::Icon;
use crate::uistate::next_id;

thread_local! {
    /// folhas abertas pelas telas (a do topo fecha com Esc)
    static OPEN: RefCell<Vec<(u64, Callback<()>)>> = const { RefCell::new(Vec::new()) };
}

/// Esc: fecha a folha local mais recente. Devolve se havia alguma.
pub fn close_local_top() -> bool {
    match OPEN.with(|o| o.borrow().last().map(|(_, cb)| *cb)) {
        Some(close) => {
            close.call(());
            true
        }
        None => false,
    }
}

#[component]
pub fn Sheet(on_close: EventHandler<()>, children: Element) -> Element {
    let mut closing = use_signal(|| false);
    let request_close = use_callback(move |_: ()| {
        if *closing.peek() {
            return;
        }
        closing.set(true);
        spawn(async move {
            rt::sleep(170).await;
            on_close.call(());
        });
    });
    let id = use_hook(|| {
        let id = next_id();
        OPEN.with(|o| o.borrow_mut().push((id, request_close)));
        id
    });
    use_drop(move || OPEN.with(|o| o.borrow_mut().retain(|(i, _)| *i != id)));
    let closing = closing();
    rsx! {
        div { class: "overlay",
            div {
                class: if closing { "backdrop closing" } else { "backdrop" },
                onclick: move |_| request_close.call(()),
            }
            div { class: if closing { "sheet closing" } else { "sheet" },
                div { class: "handle" }
                {children}
            }
        }
    }
}

#[component]
pub fn SheetItem(
    icon: &'static str,
    #[props(into)] label: String,
    #[props(into)] hint: Option<String>,
    #[props(default = TEXT.to_string(), into)] color: String,
    onclick: EventHandler<()>,
) -> Element {
    rsx! {
        div { class: "sitem press ps98 hov", onclick: move |_| onclick.call(()),
            Icon { name: icon, size: 22.0, color: color.clone() }
            div { class: "sitem-text",
                span { class: "t-strong", style: "color:{color}", "{label}" }
                if let Some(hint) = hint {
                    span { class: "t-caption c-muted", "{hint}" }
                }
            }
        }
    }
}
