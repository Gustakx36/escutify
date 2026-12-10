//! Ponte com a página: o `<audio>`, as teclas, a rede e a visibilidade da janela
//! mandam eventos para o Rust por um único canal (`dioxus.send`).

use dioxus::prelude::*;
use serde_json::Value;

use crate::uistate::dismiss_top;
use crate::{live, nav, player, resources, ONLINE};

const SCRIPT: &str = r#"
const a = new Audio();
a.preload = 'auto';
let gen = 0, last = 0, pendingSeek = null, wantPlay = false;
const send = (m) => { try { dioxus.send(m); } catch (e) {} };
const snap = (t) => {
  let buf = 0;
  try {
    const now = a.currentTime;
    for (let i = 0; i < a.buffered.length; i++) {
      if (a.buffered.start(i) <= now + 1) buf = Math.max(buf, a.buffered.end(i));
    }
  } catch (e) {}
  return { t, g: gen, pos: a.currentTime || 0, dur: isFinite(a.duration) ? a.duration : 0, buf };
};
const ev = (t) => () => send(snap(t));
const throttled = () => { const now = performance.now(); if (now - last >= 250) { last = now; send(snap('time')); } };
a.addEventListener('playing', ev('playing'));
a.addEventListener('pause', ev('pause'));
a.addEventListener('waiting', ev('waiting'));
a.addEventListener('ended', ev('ended'));
a.addEventListener('durationchange', ev('time'));
a.addEventListener('seeked', ev('time'));
a.addEventListener('timeupdate', throttled);
a.addEventListener('progress', throttled);
a.addEventListener('loadedmetadata', () => {
  if (pendingSeek !== null) { try { a.currentTime = pendingSeek; } catch (e) {} pendingSeek = null; }
  if (wantPlay) { wantPlay = false; a.play().catch(() => {}); }
  send(snap('time'));
});
a.addEventListener('error', () => { if (a.getAttribute('src')) send({ t: 'error', g: gen }); });

const ms = navigator.mediaSession;
const setMeta = (m) => {
  if (!ms) return;
  try {
    ms.metadata = m ? new MediaMetadata({ title: m.title || '', artist: m.artist || '', album: m.album || '',
      artwork: m.art ? [{ src: m.art, sizes: '640x640' }] : [] }) : null;
  } catch (e) {}
};
if (ms) {
  for (const act of ['play', 'pause', 'stop', 'nexttrack', 'previoustrack']) {
    try { ms.setActionHandler(act, () => send({ t: 'remote', action: act })); } catch (e) {}
  }
  try { ms.setActionHandler('seekto', (d) => send({ t: 'remote', action: 'seekto', pos: d.seekTime })); } catch (e) {}
}

window.__esc = {
  load(g, url, start, play, meta) {
    gen = g;
    pendingSeek = start > 0 ? start : null;
    wantPlay = play && pendingSeek !== null;
    a.src = url;
    if (play && pendingSeek === null) a.play().catch(() => {});
    setMeta(meta);
  },
  play() { a.play().catch(() => {}); },
  pause() { wantPlay = false; a.pause(); },
  seek(s) { try { a.currentTime = s; } catch (e) {} },
  stop() { wantPlay = false; pendingSeek = null; a.pause(); a.removeAttribute('src'); a.load(); setMeta(null); },
  copy(text) {
    const fallback = () => {
      const el = document.createElement('textarea');
      el.value = text; el.style.position = 'fixed'; el.style.opacity = '0';
      document.body.appendChild(el); el.select();
      try { document.execCommand('copy'); } catch (e) {}
      el.remove();
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).catch(fallback); else fallback();
  },
  focus(id, select) {
    requestAnimationFrame(() => { const el = document.getElementById(id); if (el) { el.focus(); if (select) el.select(); } });
  },
  setVolume(v) {
    const n = Number(v);
    if (Number.isFinite(n)) a.volume = Math.max(0, Math.min(1, n));
  },
};

document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
  if (e.key === 'Escape') { if (typing) e.target.blur(); send({ t: 'key', key: 'back' }); return; }
  if (e.key === 'F5' || (e.ctrlKey && (e.key === 'r' || e.key === 'R'))) { e.preventDefault(); send({ t: 'key', key: 'refresh' }); return; }
  if ((e.altKey && e.key === 'ArrowLeft') || e.key === 'BrowserBack') { e.preventDefault(); send({ t: 'key', key: 'back' }); return; }
  if (e.key === 'MediaPlayPause') { send({ t: 'remote', action: 'toggle' }); return; }
  if (e.key === 'MediaTrackNext') { send({ t: 'remote', action: 'nexttrack' }); return; }
  if (e.key === 'MediaTrackPrevious') { send({ t: 'remote', action: 'previoustrack' }); return; }
  if (!typing && e.key === ' ') { e.preventDefault(); send({ t: 'remote', action: 'toggle' }); }
}, true);
document.addEventListener('mouseup', (e) => { if (e.button === 3) { e.preventDefault(); send({ t: 'key', key: 'back' }); } });

// listas horizontais: a roda do mouse rola para o lado (no fim, devolve para a página)
document.addEventListener('wheel', (e) => {
  const el = e.target.closest && e.target.closest('.hscroll');
  if (!el || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  const max = el.scrollWidth - el.clientWidth;
  if (max <= 0) return;
  if ((e.deltaY > 0 && el.scrollLeft >= max - 1) || (e.deltaY < 0 && el.scrollLeft <= 0)) return;
  e.preventDefault();
  el.scrollLeft += e.deltaY;
}, { passive: false });

// arrastar a linha da música para a direita (mouse ou toque) → entra na fila, como no
// Spotify. O gesto fica aqui na página (fluido); ao soltar depois do ponto, clica no
// botão escondido da linha (.swipe-act), que põe a música na fila pelo Rust.
(() => {
  const AT = 76, MAX = 128;
  let g = null, blockClick = false;
  const settle = (row, under) => {
    row.classList.add('settle'); under.classList.add('settle');
    row.style.transform = ''; under.style.width = '0px'; under.classList.remove('armed');
    setTimeout(() => { row.classList.remove('settle'); under.classList.remove('settle'); }, 450);
  };
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const wrap = e.target.closest && e.target.closest('.swipe');
    if (!wrap) return;
    const row = wrap.querySelector(':scope > .trow'), under = wrap.querySelector(':scope > .swipe-under');
    if (!row || !under) return;
    g = { wrap, row, under, x: e.clientX, y: e.clientY, dir: null, raw: 0, id: e.pointerId };
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.dir) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (!(dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.5)) { g = null; return; }
      g.dir = 'x';
      g.wrap.classList.add('dragging');
      try { g.wrap.setPointerCapture(e.pointerId); } catch (err) {}
    }
    g.raw = Math.max(0, dx);
    const v = Math.min(MAX, g.raw <= AT ? g.raw : AT + (g.raw - AT) * 0.35);
    g.row.style.transform = `translateX(${v}px)`;
    g.under.style.width = v + 'px';
    g.under.classList.toggle('armed', g.raw >= AT);
    const icon = g.under.firstElementChild;
    if (icon) { icon.style.opacity = Math.min(1, v / AT); icon.style.transform = `scale(${0.5 + 0.5 * Math.min(1.25, v / AT)})`; }
    e.preventDefault();
  }, true);
  const finish = (commit) => (e) => {
    if (!g || e.pointerId !== g.id) return;
    const cur = g; g = null;
    if (cur.dir !== 'x') return;
    cur.wrap.classList.remove('dragging');
    // a linha foi arrastada: o "click" que vem depois não toca a música
    blockClick = true; setTimeout(() => { blockClick = false; }, 350);
    if (commit && cur.raw >= AT) { const act = cur.wrap.querySelector(':scope > .swipe-act'); if (act) act.click(); }
    settle(cur.row, cur.under);
  };
  document.addEventListener('pointerup', finish(true), true);
  document.addEventListener('pointercancel', finish(false), true);
  document.addEventListener('click', (e) => {
    if (blockClick && !(e.target.classList && e.target.classList.contains('swipe-act'))) { e.preventDefault(); e.stopPropagation(); }
  }, true);
})();

window.addEventListener('online', () => send({ t: 'online', v: true }));
window.addEventListener('offline', () => send({ t: 'online', v: false }));
document.addEventListener('visibilitychange', () => send({ t: 'visible', v: !document.hidden }));
send({ t: 'online', v: navigator.onLine });
send({ t: 'ready' });
await new Promise(() => {});
"#;

/// Liga a ponte (uma vez, na raiz do app) e trata os eventos para sempre.
pub fn start() {
    spawn_forever(async {
        let mut eval = document::eval(SCRIPT);
        while let Ok(msg) = eval.recv::<Value>().await {
            handle(&msg);
        }
    });
}

fn handle(msg: &Value) {
    let kind = msg.get("t").and_then(Value::as_str).unwrap_or("");
    let flag = || msg.get("v").and_then(Value::as_bool).unwrap_or(true);
    match kind {
        "remote" => player::on_remote(msg.get("action").and_then(Value::as_str).unwrap_or(""), msg),
        "key" => match msg.get("key").and_then(Value::as_str) {
            Some("back") => {
                if !dismiss_top() {
                    nav::back();
                }
            }
            Some("refresh") => resources::refresh_mounted(),
            _ => {}
        },
        "online" => {
            let online = flag();
            if *ONLINE.peek() != online {
                *ONLINE.write() = online;
            }
        }
        "visible" => {
            let visible = flag();
            if *live::ACTIVE.peek() != visible {
                *live::ACTIVE.write() = visible;
            }
            if visible {
                live::nudge_live();
            } else {
                // janela minimizada/escondida: guarda o que está tocando já
                crate::session::save(crate::session::Mode::Leave);
            }
        }
        "ready" => {
            player::apply_volume(crate::settings::volume());
            crate::session::on_bridge_ready();
        }
        _ => player::on_media_event(kind, msg),
    }
}

pub fn copy(text: &str) {
    let _ = document::eval(&format!("window.__esc && window.__esc.copy({})", Value::String(text.to_string())));
}

/// Foca um campo (e seleciona o texto) logo que aparece.
pub fn focus(id: &str, select: bool) {
    let _ = document::eval(&format!("window.__esc && window.__esc.focus({}, {select})", Value::String(id.to_string())));
}
