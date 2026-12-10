//! Protocolo interno `esc://` (no Windows: http://esc.localhost): fontes, logo e os
//! arquivos baixados no computador, com Range (o `<audio>` pula para qualquer ponto).

use std::borrow::Cow;
use std::io::{Read, Seek, SeekFrom};

use dioxus::desktop::wry::http::{header, Request, Response, StatusCode};

use crate::storage;

pub const BASE: &str = if cfg!(windows) { "http://esc.localhost" } else { "esc://localhost" };

pub const LOGO: &[u8] = include_bytes!("../assets/logo.png");

const FONTS: [(&str, &[u8]); 6] = [
    ("Inter-Regular.ttf", include_bytes!("../assets/fonts/Inter-Regular.ttf")),
    ("Inter-Medium.ttf", include_bytes!("../assets/fonts/Inter-Medium.ttf")),
    ("Inter-SemiBold.ttf", include_bytes!("../assets/fonts/Inter-SemiBold.ttf")),
    ("Inter-Bold.ttf", include_bytes!("../assets/fonts/Inter-Bold.ttf")),
    ("SpaceGrotesk-Medium.ttf", include_bytes!("../assets/fonts/SpaceGrotesk-Medium.ttf")),
    ("SpaceGrotesk-Bold.ttf", include_bytes!("../assets/fonts/SpaceGrotesk-Bold.ttf")),
];

fn respond(status: StatusCode, mime: &str, body: Cow<'static, [u8]>) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "max-age=31536000")
        .body(body)
        .unwrap()
}

fn not_found() -> Response<Cow<'static, [u8]>> {
    respond(StatusCode::NOT_FOUND, "text/plain", Cow::Borrowed(b"not found"))
}

pub fn handle(request: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let path = request.uri().path().trim_start_matches('/').to_string();
    if path == "logo.png" {
        return respond(StatusCode::OK, "image/png", Cow::Borrowed(LOGO));
    }
    if let Some(name) = path.strip_prefix("fonts/") {
        return match FONTS.iter().find(|(n, _)| *n == name) {
            Some((_, bytes)) => respond(StatusCode::OK, "font/ttf", Cow::Borrowed(bytes)),
            None => not_found(),
        };
    }
    if let Some(name) = path.strip_prefix("offline/") {
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')) || name.contains("..") {
            return not_found();
        }
        let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_string);
        return serve_file(&storage::offline_dir().join(name), name.ends_with(".audio"), range);
    }
    not_found()
}

fn serve_file(path: &std::path::Path, audio: bool, range: Option<String>) -> Response<Cow<'static, [u8]>> {
    let Ok(mut file) = std::fs::File::open(path) else { return not_found() };
    let Ok(total) = file.metadata().map(|m| m.len()) else { return not_found() };
    let mime = if audio { "audio/webm" } else { "image/jpeg" };
    let parsed = range.as_deref().and_then(|r| parse_range(r, total));
    let (start, end, partial) = match (range.is_some(), parsed) {
        (true, None) => {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Cow::Borrowed(&[][..]))
                .unwrap();
        }
        (_, Some((s, e))) => (s, e, true),
        (false, None) => (0, total.saturating_sub(1), false),
    };
    let len = if total == 0 { 0 } else { end - start + 1 };
    let mut body = vec![0u8; len as usize];
    if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut body).is_err() {
        return not_found();
    }
    let mut builder = Response::builder()
        .status(if partial { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK })
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, len.to_string())
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    if partial {
        builder = builder.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"));
    }
    builder.body(Cow::Owned(body)).unwrap()
}

/// "bytes=10-", "bytes=10-20", "bytes=-500"
fn parse_range(value: &str, total: u64) -> Option<(u64, u64)> {
    let spec = value.strip_prefix("bytes=")?.split(',').next()?.trim();
    let (a, b) = spec.split_once('-')?;
    if total == 0 {
        return None;
    }
    let last = total - 1;
    if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        return (n > 0).then(|| (total.saturating_sub(n), last));
    }
    let start: u64 = a.parse().ok()?;
    let end = if b.is_empty() { last } else { b.parse::<u64>().ok()?.min(last) };
    (start <= end).then_some((start, end))
}
