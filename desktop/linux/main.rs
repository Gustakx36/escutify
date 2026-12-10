//! Escutify para Linux: um executável só (o que a loja entrega em linux/escutify<versão>).
//!
//! Ele mesmo não usa GTK nem WebKit (só a libc), então abre em qualquer Ubuntu e:
//!   1. confere os pacotes de que o app precisa (WebKitGTK, GStreamer…); faltando algum, pergunta
//!      na tela (zenity) e instala com a senha do usuário (pkexec, ou um terminal com sudo);
//!   2. se instala em ~/.local/bin/escutify, com ícone e atalho no menu de aplicativos;
//!   3. extrai o app de verdade (embutido aqui) para ~/.local/share/Escutify/bin/<versão>/escutify
//!      e passa a vez para ele. ESCUTIFY_LAUNCHER diz ao app qual arquivo a atualização troca.
//!
//!   escutify              instala o que faltar e abre
//!   escutify --install    só instala (usado pelo install.sh da loja)
//!   escutify --uninstall  tira o atalho, o ícone e os executáveis (mantém músicas e ajustes)

use std::ffi::OsString;
use std::io::{IsTerminal, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::{env, fs};

const NAME: &str = "Escutify";
const VERSION: &str = env!("ESCUTIFY_VERSION");
/// o app de verdade (binário Dioxus/WebKitGTK), embutido pelo build-linux.sh
const APP: &[u8] = include_bytes!(env!("ESCUTIFY_APP_BIN"));
const ICON: &[u8] = include_bytes!("../assets/icon.png");

/// Pacotes do Ubuntu 26.04 de que o app precisa: as bibliotecas que ele carrega (ldd) e os
/// plugins do GStreamer que o WebKit usa para tocar o Opus/WebM (base: opus; good: matroska;
/// pulseaudio: saída de som).
const PACKAGES: &[&str] = &[
    "libwebkit2gtk-4.1-0",
    "libgtk-3-0t64",
    "libxdo3",
    "libssl3t64",
    "gstreamer1.0-plugins-base",
    "gstreamer1.0-plugins-good",
    "gstreamer1.0-pulseaudio",
];

fn home() -> PathBuf {
    env::var_os("HOME").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| "/tmp".into())
}

fn data_home() -> PathBuf {
    env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".local/share"))
}

/// onde o lançador fica instalado (é este arquivo que a atualização automática troca)
fn installed_launcher() -> PathBuf {
    home().join(".local/bin/escutify")
}

/// mesma pasta de dados do app (dirs::data_local_dir()/Escutify)
fn bin_root() -> PathBuf {
    data_home().join(NAME).join("bin")
}

fn desktop_file() -> PathBuf {
    data_home().join("applications/escutify.desktop")
}

fn icon_file() -> PathBuf {
    data_home().join("icons/hicolor/192x192/apps/escutify.png")
}

fn graphical() -> bool {
    env::var_os("DISPLAY").is_some() || env::var_os("WAYLAND_DISPLAY").is_some()
}

fn has(cmd: &str) -> bool {
    env::var_os("PATH")
        .map(|p| env::split_paths(&p).any(|d| d.join(cmd).is_file()))
        .unwrap_or(false)
}

// ── diálogos ─────────────────────────────────────────────────────────────────────────────

fn zenity(args: &[&str]) -> Option<bool> {
    if !graphical() || !has("zenity") {
        return None;
    }
    let status = Command::new("zenity")
        .args(args)
        .args(["--title", NAME, "--width", "420"])
        .stderr(Stdio::null())
        .status()
        .ok()?;
    Some(status.success())
}

/// Sim/não na tela (zenity, kdialog) ou no terminal. None = não há como perguntar.
fn ask(text: &str, yes: &str) -> Option<bool> {
    if let Some(answer) = zenity(&["--question", "--text", text, "--ok-label", yes, "--cancel-label", "Cancelar"]) {
        return Some(answer);
    }
    if graphical() && has("kdialog") {
        return Command::new("kdialog").args(["--title", NAME, "--yesno", text]).status().ok().map(|s| s.success());
    }
    if std::io::stdin().is_terminal() {
        print!("{text}\n[S/n] ");
        let _ = std::io::stdout().flush();
        let mut line = String::new();
        std::io::stdin().read_line(&mut line).ok()?;
        return Some(!line.trim().to_lowercase().starts_with('n'));
    }
    None
}

fn show_error(text: &str) {
    eprintln!("{NAME}: {text}");
    if zenity(&["--error", "--no-markup", "--text", text]).is_none() && graphical() && has("kdialog") {
        let _ = Command::new("kdialog").args(["--title", NAME, "--error", text]).status();
    }
}

fn notify(text: &str) {
    if graphical() && has("notify-send") {
        let _ = Command::new("notify-send").args(["-a", NAME, "-i", "escutify", NAME, text]).status();
    }
}

// ── pacotes do sistema ───────────────────────────────────────────────────────────────────

fn package_installed(pkg: &str) -> Option<bool> {
    let out = Command::new("dpkg-query").args(["-W", "-f=${db:Status-Status}", pkg]).stderr(Stdio::null()).output().ok()?;
    Some(String::from_utf8_lossy(&out.stdout).trim() == "installed")
}

/// Pacotes que faltam. Sem dpkg (outra distribuição) não dá para conferir: segue e tenta abrir.
fn missing_packages() -> Vec<&'static str> {
    if !has("dpkg-query") {
        return vec![];
    }
    PACKAGES.iter().copied().filter(|p| package_installed(p) == Some(false)).collect()
}

enum Installed {
    Done,
    /// a instalação seguiu num terminal, que abre o Escutify no fim
    InTerminal,
}

fn install_packages(pkgs: &[&str]) -> Result<Installed, String> {
    let list = pkgs.join(" ");
    // nomes fixos daqui de cima: nada vindo de fora entra no comando
    let script = format!(
        "export DEBIAN_FRONTEND=noninteractive; apt-get install -y {list} || (apt-get update && apt-get install -y {list})"
    );
    let manual = format!("Instale pelo terminal e abra o Escutify de novo:\n\nsudo apt install {list}");

    // na tela: o pkexec mostra a janela de senha do sistema
    if graphical() && has("pkexec") {
        let progress = if has("zenity") {
            Command::new("zenity")
                .args(["--progress", "--pulsate", "--no-cancel", "--auto-close", "--title", NAME, "--width", "420"])
                .args(["--text", "Instalando o que o Escutify precisa… (pode levar alguns minutos)"])
                .stdin(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .ok()
        } else {
            None
        };
        let status = Command::new("pkexec").args(["sh", "-c", &script]).status();
        if let Some(mut p) = progress {
            if let Some(mut stdin) = p.stdin.take() {
                let _ = stdin.write_all(b"100\n");
            }
            let _ = p.kill();
            let _ = p.wait();
        }
        return match status.map(|s| s.code()) {
            Ok(Some(0)) => Ok(Installed::Done),
            // 126: a janela de senha foi fechada; 127: sem autorização
            Ok(Some(126 | 127)) => Err(format!("A instalação foi cancelada.\n\n{manual}")),
            _ => Err(format!("A instalação dos pacotes falhou.\n\n{manual}")),
        };
    }

    // no terminal (ex.: rodando pelo install.sh)
    if std::io::stdin().is_terminal() {
        println!("==> sudo apt-get install -y {list}");
        let ok = Command::new("sudo").args(["sh", "-c", &script]).status().is_ok_and(|s| s.success());
        return if ok { Ok(Installed::Done) } else { Err(format!("A instalação dos pacotes falhou.\n\n{manual}")) };
    }

    // sem pkexec: abre um terminal com o sudo e, no fim, o próprio Escutify
    if graphical() {
        let me = env::current_exe().map_err(|e| e.to_string())?;
        let me = me.to_string_lossy().replace('\'', r"'\''");
        let shell = format!(
            "echo 'O Escutify precisa instalar: {list}'; echo; sudo sh -c '{script}' && {{ setsid -f '{me}' >/dev/null 2>&1; exit 0; }}; \
             echo; read -p 'A instalação falhou. Enter para fechar.' x"
        );
        let terminals: [(&str, &[&str]); 5] = [
            ("ptyxis", &["--new-window", "--"]),
            ("gnome-terminal", &["--"]),
            ("konsole", &["-e"]),
            ("x-terminal-emulator", &["-e"]),
            ("xterm", &["-e"]),
        ];
        for (term, args) in terminals {
            if has(term) && Command::new(term).args(args).args(["sh", "-c", &shell]).spawn().is_ok() {
                return Ok(Installed::InTerminal);
            }
        }
    }
    Err(manual)
}

/// Confere os pacotes e instala os que faltarem. Ok(false) = continua num terminal (sair agora).
fn ensure_packages() -> Result<bool, String> {
    let missing = missing_packages();
    if missing.is_empty() {
        return Ok(true);
    }
    let text = format!(
        "Para abrir e tocar as músicas, o Escutify precisa instalar estes pacotes do Ubuntu:\n\n{}\n\nO sistema vai pedir a sua senha.",
        missing.iter().map(|p| format!("  • {p}")).collect::<Vec<_>>().join("\n")
    );
    match ask(&text, "Instalar") {
        Some(false) => return Err(format!("O Escutify não abre sem esses pacotes.\n\nsudo apt install {}", missing.join(" "))),
        // sem zenity e sem terminal: a própria janela de senha do pkexec é a pergunta
        Some(true) | None => {}
    }
    match install_packages(&missing)? {
        Installed::InTerminal => return Ok(false),
        Installed::Done => {}
    }
    let still = missing_packages();
    if !still.is_empty() {
        return Err(format!("Ainda faltam pacotes:\n\nsudo apt install {}", still.join(" ")));
    }
    Ok(true)
}

// ── instalação no usuário ────────────────────────────────────────────────────────────────

/// Grava só se mudou (tmp + rename: nunca fica pela metade). true = gravou.
fn write_if_changed(path: &Path, data: &[u8], mode: u32) -> std::io::Result<bool> {
    if fs::read(path).is_ok_and(|old| old == data) {
        return Ok(false);
    }
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, data)?;
    fs::set_permissions(&tmp, fs::Permissions::from_mode(mode))?;
    fs::rename(&tmp, path)?;
    Ok(true)
}

/// Copia este arquivo para ~/.local/bin/escutify (se não for ele mesmo) e cria o atalho.
/// Devolve o caminho do lançador instalado (ou o atual, se não deu para copiar).
fn install_self() -> PathBuf {
    let target = installed_launcher();
    let Ok(me) = env::current_exe() else { return target };
    let same = fs::canonicalize(&me).ok() == fs::canonicalize(&target).ok();
    let launcher = if same {
        target
    } else {
        match fs::read(&me).and_then(|data| write_if_changed(&target, &data, 0o755)) {
            Ok(_) => target,
            Err(err) => {
                eprintln!("{NAME}: não consegui copiar para {}: {err}", target.display());
                me
            }
        }
    };
    let _ = write_if_changed(&icon_file(), ICON, 0o644);
    let exec = launcher.to_string_lossy().replace('\\', r"\\").replace('"', r#"\""#);
    let entry = format!(
        "[Desktop Entry]\nType=Application\nName={NAME}\nComment=Suas playlists, tocando do seu servidor\n\
         Exec=\"{exec}\"\nIcon=escutify\nTerminal=false\nCategories=AudioVideo;Audio;Player;\n\
         StartupWMClass=escutify\nStartupNotify=true\n"
    );
    if write_if_changed(&desktop_file(), entry.as_bytes(), 0o644).is_ok_and(|new| new) {
        notify("Instalado. O Escutify está no menu de aplicativos.");
    }
    launcher
}

/// Extrai o app desta versão (se ainda não estiver lá) e apaga as versões antigas.
fn extract_app() -> std::io::Result<PathBuf> {
    let root = bin_root();
    let app = root.join(VERSION).join("escutify");
    if fs::metadata(&app).map(|m| m.len()).ok() != Some(APP.len() as u64) {
        write_if_changed(&app, APP, 0o755)?;
    }
    if let Ok(entries) = fs::read_dir(&root) {
        for e in entries.flatten() {
            if e.file_name() != VERSION {
                let _ = fs::remove_dir_all(e.path());
            }
        }
    }
    Ok(app)
}

fn uninstall() {
    for f in [desktop_file(), icon_file(), installed_launcher()] {
        let _ = fs::remove_file(f);
    }
    let _ = fs::remove_dir_all(bin_root());
    println!("{NAME} removido (as músicas baixadas e os ajustes ficam em {}).", data_home().join(NAME).display());
}

fn main() {
    let args: Vec<OsString> = env::args_os().skip(1).collect();
    let flag = |f: &str| args.iter().any(|a| a == f);
    if flag("--version") {
        println!("{NAME} {VERSION}");
        return;
    }
    if flag("--uninstall") {
        uninstall();
        return;
    }

    match ensure_packages() {
        Ok(true) => {}
        Ok(false) => return,
        Err(err) => {
            show_error(&err);
            std::process::exit(1);
        }
    }
    let launcher = install_self();
    if flag("--install") {
        println!("{NAME} {VERSION} instalado: abra pelo menu de aplicativos ou rode `escutify`.");
        return;
    }

    let app = match extract_app() {
        Ok(app) => app,
        Err(err) => {
            show_error(&format!("Não consegui preparar o app em {}: {err}", bin_root().display()));
            std::process::exit(1);
        }
    };
    let err = Command::new(&app).args(&args).env("ESCUTIFY_LAUNCHER", &launcher).exec();
    show_error(&format!("Não consegui abrir o Escutify: {err}"));
    std::process::exit(1);
}
