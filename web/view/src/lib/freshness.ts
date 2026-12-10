/**
 * Site publicado de novo com a aba aberta: o app (SPA) seguia rodando o código velho
 * da memória até alguém recarregar — era o "voltou a acontecer" depois de um deploy.
 *
 * Ao voltar para a aba (no máximo 1x por minuto), confere o index.html no servidor;
 * se o script principal mudou e não tem música tocando, recarrega. Tocando, espera:
 * confere de novo na próxima volta para a aba.
 */

const CHECK_EVERY_MS = 60_000;

function scriptOf(html: string): string | null {
  return html.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? null;
}

function playing(): boolean {
  return Array.from(document.querySelectorAll("audio")).some((a) => !a.paused && !a.ended);
}

export function watchForNewVersion() {
  const running = Array.from(document.scripts)
    .map((s) => s.getAttribute("src") ?? "")
    .map((src) => scriptOf(src))
    .find(Boolean);
  if (!running) return; // dev (Vite): não tem /assets/index-*.js
  let lastCheck = Date.now();

  const check = async () => {
    if (document.visibilityState !== "visible" || Date.now() - lastCheck < CHECK_EVERY_MS) return;
    lastCheck = Date.now();
    try {
      const response = await fetch("/", { cache: "no-store" });
      if (!response.ok) return;
      const latest = scriptOf(await response.text());
      if (latest && latest !== running && !playing()) window.location.reload();
    } catch {
      /* sem rede: tenta na próxima */
    }
  };

  document.addEventListener("visibilitychange", () => void check());
  window.addEventListener("focus", () => void check());
}
