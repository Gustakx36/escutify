//! Ajustes guardados no computador: token, nome/papel, cor de destaque.

use dioxus::prelude::*;
use serde::{Deserialize, Serialize};

use crate::theme::{self, Accent};
use crate::{api, nav, resources, storage};

const FILE: &str = "settings.json";

fn default_volume() -> f64 {
    1.0
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub token: String,
    pub user: String,
    pub role: String,
    pub accent: String,
    /// 0.0–1.0, volume do player no computador
    #[serde(default = "default_volume")]
    pub volume: f64,
    /// "Reprodução automática": quando a fila acaba, continua com músicas parecidas
    #[serde(default = "default_true")]
    pub autoplay: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            token: String::new(),
            user: String::new(),
            role: String::new(),
            accent: String::new(),
            volume: default_volume(),
            autoplay: true,
        }
    }
}

impl Settings {
    pub fn connected(&self) -> bool {
        !self.token.is_empty()
    }
    pub fn is_admin(&self) -> bool {
        self.role == "admin"
    }
    pub fn accent(&self) -> Accent {
        theme::accent(&self.accent)
    }
}

pub static SETTINGS: GlobalSignal<Settings> = Signal::global(|| {
    let mut settings: Settings = storage::read(FILE).unwrap_or_default();
    api::configure(&settings.token);
    settings.volume = if settings.volume.is_finite() {
        settings.volume.clamp(0.0, 1.0)
    } else {
        1.0
    };
    settings
});

fn save() {
    storage::write(FILE, &*SETTINGS.peek());
}

pub fn accent() -> Accent {
    SETTINGS.read().accent()
}

pub fn connect(token: &str, user: String, role: String) {
    api::configure(token);
    {
        let mut s = SETTINGS.write();
        s.token = token.trim().to_string();
        s.user = user;
        s.role = if role == "admin" { role } else { "user".into() };
    }
    save();
}

/// atualiza nome/papel com o que o servidor diz (ex.: virou admin)
pub fn refresh_identity(user: String, role: String) {
    {
        let mut s = SETTINGS.write();
        s.user = user;
        s.role = role;
    }
    save();
}

pub fn disconnect() {
    crate::session::forget();
    resources::clear_all();
    api::configure("");
    {
        let mut s = SETTINGS.write();
        s.token.clear();
        s.user.clear();
        s.role = "user".into();
    }
    nav::reset();
    save();
}

pub fn autoplay() -> bool {
    SETTINGS.peek().autoplay
}

pub fn set_autoplay(on: bool) {
    SETTINGS.write().autoplay = on;
    save();
}

pub fn set_accent(key: &str) {
    SETTINGS.write().accent = key.to_string();
    save();
}

pub fn volume() -> f64 {
    SETTINGS.read().volume
}

pub fn set_volume(v: f64) {
    let v = if v.is_finite() { v.clamp(0.0, 1.0) } else { 1.0 };
    SETTINGS.write().volume = v;
    save();
    crate::player::apply_volume(v);
}
