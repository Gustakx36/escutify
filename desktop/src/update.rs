//! Atualização automática pela loja (app.cutwise.site/escutify): ao abrir e a cada 30 min
//! consulta /api/latest?platform=desktop; se a versão publicada for MAIOR que esta,
//! aparece o aviso com "Atualizar". O .exe novo é baixado ao lado do atual com a chave da
//! loja, conferido pelo SHA-256 publicado, troca de lugar com ele (o Windows deixa renomear
//! um .exe em uso) e o app reabre sozinho.
//!
//! No Linux (platform=linux) o arquivo trocado é o executável único da loja, o lançador em
//! ~/.local/bin/escutify (vem em ESCUTIFY_LAUNCHER). Reabrir por ele extrai o app novo.

use std::cmp::Ordering;
use std::path::{Path, PathBuf};
use std::time::Duration;

use dioxus::prelude::*;
use tokio::sync::watch;

use crate::uistate::{toast, Tone};
use crate::{api, offline, rt};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// chave de download da loja (arquivo fora do código: desktop/store.key)
const STORE_KEY: &str = include_str!("../store.key");
const CHECK_EVERY_MS: u64 = 30 * 60 * 1000;
/// o app novo recebe isto ao reabrir depois de se atualizar
const AFTER_UPDATE: &str = "--after-update";
/// começo de todo executável da plataforma (confere que não veio outra coisa)
const MAGIC: &[u8] = if cfg!(windows) { b"MZ" } else { b"\x7fELF" };

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Phase {
    Idle,
    Downloading,
    Restarting,
}

#[derive(Clone, Debug, PartialEq)]
pub struct UpdateState {
    pub available: Option<String>,
    pub phase: Phase,
    /// 0..1; None = tamanho desconhecido
    pub progress: Option<f64>,
}

pub static UPDATE: GlobalSignal<UpdateState> =
    Signal::global(|| UpdateState { available: None, phase: Phase::Idle, progress: None });

/// "1.10.0" > "1.9.3"
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let parse = |v: &str| v.split('.').map(|p| p.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let (mut pa, mut pb) = (parse(a), parse(b));
    let len = pa.len().max(pb.len());
    pa.resize(len, 0);
    pb.resize(len, 0);
    pa.cmp(&pb)
}

/// O arquivo que a atualização troca: no Windows o próprio .exe; no Linux o lançador
/// (sem ele, ex.: rodando pelo cargo, não há o que atualizar).
fn target_exe() -> Option<PathBuf> {
    if cfg!(windows) {
        std::env::current_exe().ok()
    } else {
        std::env::var_os("ESCUTIFY_LAUNCHER").filter(|v| !v.is_empty()).map(PathBuf::from)
    }
}

#[cfg(unix)]
fn make_executable(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())
}

#[cfg(not(unix))]
fn make_executable(_: &Path) -> Result<(), String> {
    Ok(())
}

fn sibling(exe: &Path, suffix: &str) -> PathBuf {
    let mut name = exe.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    exe.with_file_name(name)
}

/// Antes de abrir a janela: apaga o .exe antigo da última atualização e, logo depois
/// de atualizar, espera o processo antigo fechar (o WebView2 dele ainda está saindo).
pub fn on_launch() {
    if std::env::args().any(|a| a == AFTER_UPDATE) {
        std::thread::sleep(Duration::from_millis(1500));
    }
    if let Ok(exe) = std::env::current_exe() {
        let _ = std::fs::remove_file(sibling(&exe, ".old"));
    }
}

async fn check() {
    // build de desenvolvimento: não troca o .exe do cargo
    if cfg!(debug_assertions) || target_exe().is_none() {
        return;
    }
    // sem rede: tenta na próxima vez
    let Ok(latest) = api::store_latest().await else { return };
    let available = latest.version.filter(|v| compare_versions(v, VERSION).is_gt());
    if UPDATE.peek().available != available {
        UPDATE.write().available = available;
    }
}

/// Enquanto conectado: consulta ao abrir e a cada 30 min. Avisa se acabou de atualizar.
pub fn start_checks() -> Task {
    if std::env::args().any(|a| a == AFTER_UPDATE) {
        toast(format!("Escutify atualizado para a versão {VERSION}"), Tone::Success);
    }
    spawn(async {
        loop {
            check().await;
            rt::sleep(CHECK_EVERY_MS).await;
        }
    })
}

/// "Atualizar": baixa, troca o .exe e reabre.
pub fn start() {
    if UPDATE.peek().phase != Phase::Idle {
        return;
    }
    {
        let mut state = UPDATE.write();
        state.phase = Phase::Downloading;
        state.progress = None;
    }
    spawn_forever(async {
        match install().await {
            Ok(exe) => {
                UPDATE.write().phase = Phase::Restarting;
                if std::process::Command::new(&exe).arg(AFTER_UPDATE).spawn().is_ok() {
                    std::process::exit(0);
                }
                toast("Atualizado. Feche e abra o Escutify.", Tone::Success);
            }
            Err(err) => {
                UPDATE.write().phase = Phase::Idle;
                toast(format!("Não consegui atualizar: {err}"), Tone::Error);
            }
        }
    });
}

async fn install() -> Result<PathBuf, String> {
    let exe = target_exe().ok_or("este Escutify não foi aberto pelo instalador da loja")?;
    let (new, partial) = (sibling(&exe, ".new"), sibling(&exe, ".new.part"));
    let (tx, mut rx) = watch::channel::<Option<f64>>(None);
    let latest = api::store_latest().await?;
    let (Some(download), Some(sha256)) = (latest.download, latest.sha256) else {
        return Err("nenhuma versão publicada na loja".into());
    };
    // a chave da loja vai na URL; o token do Escutify NÃO vai para a loja (token vazio)
    let url = format!("{download}?k={}", STORE_KEY.trim());
    let handle = rt::RT.spawn(offline::fetch_to_file(url, String::new(), new.clone(), partial.clone(), tx));
    spawn_forever(async move {
        while rx.changed().await.is_ok() {
            let value = *rx.borrow();
            UPDATE.write().progress = value;
        }
    });
    let result = handle.await.map_err(|e| e.to_string()).and_then(|r| r);
    if let Err(err) = result {
        let _ = std::fs::remove_file(&partial);
        return Err(err);
    }
    // só troca se veio exatamente o arquivo publicado
    let data = std::fs::read(&new).map_err(|e| e.to_string())?;
    let got: String = {
        use sha2::Digest;
        sha2::Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect()
    };
    if !data.starts_with(MAGIC) || !got.eq_ignore_ascii_case(sha256.trim()) {
        let _ = std::fs::remove_file(&new);
        return Err("o arquivo baixado não confere (SHA-256)".into());
    }
    if cfg!(unix) {
        make_executable(&new)?;
        // no Linux o rename troca o arquivo de uma vez, mesmo com ele em uso
        std::fs::rename(&new, &exe).map_err(|e| e.to_string())?;
        return Ok(exe);
    }
    let old = sibling(&exe, ".old");
    let _ = std::fs::remove_file(&old);
    std::fs::rename(&exe, &old).map_err(|e| e.to_string())?;
    if let Err(err) = std::fs::rename(&new, &exe) {
        // desfaz: o app continua como estava
        let _ = std::fs::rename(&old, &exe);
        return Err(err.to_string());
    }
    Ok(exe)
}
