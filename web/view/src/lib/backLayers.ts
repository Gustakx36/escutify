/**
 * "Voltar" do Android/navegador fechando as telas que abrem por cima da página
 * (player, fila, escolher versão), como num app.
 *
 * Abrir uma camada empurra uma entrada no histórico com a MESMA URL (o React Router
 * não muda de página). O voltar tira essa entrada → `popstate` → a camada fecha.
 * Fechar pela tela (botão, arrastar) faz `history.back()` para não sobrar entrada.
 * Fechar porque vai navegar para outra página não mexe no histórico (o `back()` é
 * assíncrono e desfaria a navegação); a entrada que sobra é pulada no próximo voltar.
 */

interface Layer {
  id: number;
  /** só muda o estado da tela; o histórico já foi tratado */
  close: () => void;
}

const stack: Layer[] = [];
let seq = 0;

function layerOf(state: unknown): number | null {
  const id = (state as { escutifyLayer?: unknown } | null)?.escutifyLayer;
  return typeof id === "number" ? id : null;
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", (event) => {
    const current = layerOf(event.state);
    // entrada de uma camada que já fechou (fechou para navegar): pula
    if (current !== null && !stack.some((l) => l.id === current)) {
      window.history.back();
      return;
    }
    // fecha as camadas abertas depois da entrada em que o histórico parou
    for (let i = stack.length - 1; i >= 0; i--) {
      const layer = stack[i];
      if (current !== null && layer.id <= current) break;
      stack.splice(i, 1);
      layer.close();
    }
  });
}

/** Abriu uma camada: o voltar passa a fechá-la (chama `close`). Devolve o id. */
export function openLayer(close: () => void): number {
  const id = ++seq;
  stack.push({ id, close });
  window.history.pushState({ ...(window.history.state ?? {}), escutifyLayer: id }, "");
  return id;
}

/**
 * Fechou pela tela: tira a camada (e as abertas depois dela) e a entrada do histórico.
 * `navigating`: vai trocar de página logo em seguida — não volta o histórico.
 */
export function closeLayer(id: number | null, navigating = false) {
  if (id === null) return;
  const at = stack.findIndex((l) => l.id === id);
  if (at < 0) return;
  stack.splice(at);
  const top = layerOf(window.history.state);
  if (!navigating && top !== null && top >= id) window.history.back();
}
