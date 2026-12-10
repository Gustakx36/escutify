#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Escutify para desktop: suas playlists públicas do Spotify, tocando do seu servidor.
//! A mesma cara e o mesmo comportamento do app do celular.

mod api;
mod bridge;
mod format;
mod icons;
mod live;
mod nav;
mod offline;
mod player;
mod protocol;
mod resources;
mod rt;
mod session;
mod settings;
mod storage;
mod theme;
mod ui;
mod uistate;
mod update;

use dioxus::desktop::tao::window::{Icon, Theme};
use dioxus::desktop::{Config, LogicalSize, WindowBuilder};
use dioxus::prelude::*;

/// Conexão atual: sem internet o app usa o que guardou e só toca o que está no computador.
pub static ONLINE: GlobalSignal<bool> = Signal::global(|| true);

fn window_icon() -> Option<Icon> {
    let decoder = png::Decoder::new(&include_bytes!("../assets/icon.png")[..]);
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).ok()?;
    if info.color_type != png::ColorType::Rgba || info.bit_depth != png::BitDepth::Eight {
        return None;
    }
    buf.truncate(info.buffer_size());
    Icon::from_rgba(buf, info.width, info.height).ok()
}

fn main() {
    update::on_launch();
    let window = WindowBuilder::new()
        .with_title("Escutify")
        .with_inner_size(LogicalSize::new(1180.0, 820.0))
        .with_min_inner_size(LogicalSize::new(420.0, 640.0))
        .with_theme(Some(Theme::Dark));
    let mut config = Config::new()
        .with_window(window)
        .with_menu(None)
        .with_background_color((5, 7, 6, 255))
        .with_data_directory(storage::dir().join("webview"))
        .with_disable_context_menu(!cfg!(debug_assertions))
        .with_custom_head(ui::head())
        .with_custom_protocol("esc", protocol::handle);
    if let Some(icon) = window_icon() {
        config = config.with_icon(icon);
    }
    dioxus::LaunchBuilder::new().with_cfg(config).launch(ui::shell::App);
}
