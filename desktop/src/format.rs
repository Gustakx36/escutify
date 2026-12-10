//! Textos e cores derivados (mesmas regras do app do celular).

use chrono::{Datelike, Local, TimeZone, Timelike};

/// 225 → "3:45"
pub fn time(seconds: f64) -> String {
    if !seconds.is_finite() || seconds < 0.0 {
        return "0:00".into();
    }
    let total = seconds.floor() as i64;
    let (h, m, s) = (total / 3600, (total % 3600) / 60, total % 60);
    if h > 0 { format!("{h}:{m:02}:{s:02}") } else { format!("{m}:{s:02}") }
}

pub fn duration(ms: Option<f64>) -> String {
    match ms {
        Some(ms) if ms > 0.0 => time(ms / 1000.0),
        _ => String::new(),
    }
}

/// 13234516 → "3 h 40 min"
pub fn total(ms: f64) -> String {
    let minutes = (ms / 60000.0).round() as i64;
    if minutes < 60 {
        return format!("{minutes} min");
    }
    let (h, m) = (minutes / 60, minutes % 60);
    if m > 0 { format!("{h} h {m} min") } else { format!("{h} h") }
}

pub fn bytes(bytes: f64) -> String {
    const MB: f64 = 1024.0 * 1024.0;
    const GB: f64 = MB * 1024.0;
    if bytes < MB {
        format!("{} KB", (bytes / 1024.0).round() as i64)
    } else if bytes < GB {
        format!("{:.0} MB", bytes / MB)
    } else {
        format!("{:.1} GB", bytes / GB)
    }
}

pub fn greeting() -> &'static str {
    match Local::now().hour() {
        5..=11 => "Bom dia",
        12..=17 => "Boa tarde",
        _ => "Boa noite",
    }
}

pub fn capitalize(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

pub fn initial(text: &str, fallback: char) -> String {
    text.chars().next().unwrap_or(fallback).to_uppercase().collect()
}

pub fn plural(count: i64, one: &str, many: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { many })
}

/// timestamp (segundos) → "agora", "há 5 min", "há 3 h", "ontem", "há 4 dias", "12/10"
pub fn ago(timestamp: Option<f64>) -> String {
    let Some(ts) = timestamp.filter(|t| *t > 0.0) else { return "nunca".into() };
    let seconds = crate::rt::now_ms() / 1000.0 - ts;
    if seconds < 90.0 {
        return "agora".into();
    }
    if seconds < 3600.0 {
        return format!("há {} min", (seconds / 60.0).round() as i64);
    }
    if seconds < 86400.0 {
        return format!("há {} h", (seconds / 3600.0).round() as i64);
    }
    let days = (seconds / 86400.0).floor() as i64;
    if days == 1 {
        return "ontem".into();
    }
    if days < 30 {
        return format!("há {days} dias");
    }
    match Local.timestamp_opt(ts as i64, 0).single() {
        Some(date) => format!("{:02}/{:02}", date.day(), date.month()),
        None => String::new(),
    }
}

// ── cores ──

pub fn hex_to_rgb(hex: &str) -> [f64; 3] {
    let clean = hex.trim_start_matches('#');
    let full: String = if clean.len() == 3 { clean.chars().flat_map(|c| [c, c]).collect() } else { clean.chars().take(6).collect() };
    let value = u32::from_str_radix(&full, 16).unwrap_or(0);
    [((value >> 16) & 255) as f64, ((value >> 8) & 255) as f64, (value & 255) as f64]
}

/// mistura `a` com `b` (t=0 → a, t=1 → b)
pub fn mix(a: &str, b: &str, t: f64) -> String {
    let ca = hex_to_rgb(a);
    let cb = hex_to_rgb(b);
    let c = |i: usize| (ca[i] + (cb[i] - ca[i]) * t).round().clamp(0.0, 255.0) as u8;
    format!("#{:02x}{:02x}{:02x}", c(0), c(1), c(2))
}
