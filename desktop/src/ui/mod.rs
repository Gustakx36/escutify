//! Interface: os mesmos componentes e telas do app do celular, em Dioxus.

pub mod collection;
pub mod kit;
pub mod overlays;
pub mod rows;
pub mod screens;
pub mod sheet;
pub mod shell;

use std::ops::Deref;
use std::rc::Rc;

use crate::protocol;

const CSS: &str = include_str!("../../assets/style.css");

pub fn head() -> String {
    format!(
        "<meta name=\"color-scheme\" content=\"dark\"><title>Escutify</title><style>{}</style>",
        CSS.replace("{BASE}", protocol::BASE)
    )
}

/// Dado grande passado como prop: compara pela referência (barato), não pelo conteúdo.
pub struct Shared<T>(pub Rc<T>);

impl<T> Clone for Shared<T> {
    fn clone(&self) -> Self {
        Shared(self.0.clone())
    }
}

impl<T> PartialEq for Shared<T> {
    fn eq(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.0, &other.0)
    }
}

impl<T> Deref for Shared<T> {
    type Target = T;
    fn deref(&self) -> &T {
        &self.0
    }
}

impl<T> Shared<T> {
    pub fn new(value: T) -> Self {
        Shared(Rc::new(value))
    }
}
