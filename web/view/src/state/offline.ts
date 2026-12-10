// Músicas baixadas no aparelho (PWA no iPhone): o MP3 fica no Cache Storage e o
// service worker (public/sw.js) serve /offline/audio/<id> com Range (206), que o
// Safari exige para tocar e pular na faixa. Metadados e fila ficam no localStorage:
// fechar o app no meio de um download retoma de onde parou (o iOS só baixa com o app aberto).
import { useSyncExternalStore } from "react";

import { isAppleMobile, mp3StreamUrl } from "../api/client";
import type { Track } from "../api/types";

/** Só no app instalado no iPhone (aberto pelo ícone): Safari comum, Android e computador ficam como estão. */
export const offlineEnabled =
  isAppleMobile &&
  (window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

const AUDIO_CACHE = "escutify-audio-v1";
const META_KEY = "escutify_offline_tracks";
const QUEUE_KEY = "escutify_offline_queue";
const RETRIES = 2;

export interface OfflineState {
  tracks: Track[];
  queue: Track[];
  downloading: { id: string; received: number; total: number | null } | null;
  failed: number;
}

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

let state: OfflineState = { tracks: load(META_KEY, []), queue: load(QUEUE_KEY, []), downloading: null, failed: 0 };
const listeners = new Set<() => void>();
let running = false;

function set(next: Partial<OfflineState>) {
  state = { ...state, ...next };
  try {
    if (next.tracks) localStorage.setItem(META_KEY, JSON.stringify(state.tracks));
    if (next.queue) localStorage.setItem(QUEUE_KEY, JSON.stringify(state.queue));
  } catch {
    /* localStorage cheio: segue só na memória */
  }
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useOffline(): OfflineState {
  return useSyncExternalStore(subscribe, () => state);
}

export function offlineUrl(trackId: string): string {
  return `/offline/audio/${encodeURIComponent(trackId)}`;
}

export function isDownloaded(trackId: string): boolean {
  return state.tracks.some((t) => t.id === trackId);
}

/** Só dá para tocar do aparelho quando o service worker já controla a página. */
export function offlinePlayable(trackId: string): boolean {
  return offlineEnabled && isDownloaded(trackId) && !!navigator.serviceWorker?.controller;
}

/** Coloca na fila de download do aparelho. Devolve quantas entraram. */
export function downloadTracks(tracks: Track[]): number {
  const known = new Set([...state.tracks, ...state.queue].map((t) => t.id));
  const fresh = tracks.filter((t) => t.status !== "unavailable" && !known.has(t.id) && (known.add(t.id), true));
  if (fresh.length) set({ queue: [...state.queue, ...fresh], failed: 0 });
  void run();
  return fresh.length;
}

export async function removeDownload(trackId: string): Promise<void> {
  set({ tracks: state.tracks.filter((t) => t.id !== trackId), queue: state.queue.filter((t) => t.id !== trackId) });
  const cache = await caches.open(AUDIO_CACHE);
  await cache.delete(offlineUrl(trackId));
}

export async function removeAllDownloads(): Promise<void> {
  set({ tracks: [], queue: [], failed: 0 });
  await caches.delete(AUDIO_CACHE);
}

export function cancelQueue(): void {
  set({ queue: state.queue.filter((t) => t.id === state.downloading?.id) });
}

async function fetchMp3(track: Track): Promise<Blob> {
  const response = await fetch(mp3StreamUrl(track.id));
  if (!response.ok || !(response.headers.get("content-type") || "").startsWith("audio/")) {
    throw new Error(`HTTP ${response.status}`);
  }
  const total = Number(response.headers.get("content-length")) || null;
  if (!response.body) return response.blob();
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let received = 0;
  let shownAt = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    received += value.length;
    if (received - shownAt > 256 * 1024) {
      shownAt = received;
      set({ downloading: { id: track.id, received, total } });
    }
  }
  if (total && received !== total) throw new Error("download incompleto");
  return new Blob(parts, { type: "audio/mpeg" });
}

/** Baixa a fila uma música por vez (o servidor baixa/converte se ainda não tiver). */
async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (state.queue.length) {
      if (!navigator.onLine) break; // volta sozinho no evento "online"
      const track = state.queue[0];
      set({ downloading: { id: track.id, received: 0, total: null } });
      let saved = false;
      for (let attempt = 0; attempt <= RETRIES && !saved; attempt++) {
        try {
          const blob = await fetchMp3(track);
          const cache = await caches.open(AUDIO_CACHE);
          await cache.put(
            offlineUrl(track.id),
            new Response(blob, { headers: { "Content-Type": "audio/mpeg", "Content-Length": String(blob.size) } }),
          );
          saved = true;
        } catch {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
      // removido da fila enquanto baixava? não entra na lista
      const stillWanted = state.queue.some((t) => t.id === track.id);
      set({
        queue: state.queue.filter((t) => t.id !== track.id),
        tracks: saved && stillWanted ? [...state.tracks.filter((t) => t.id !== track.id), track] : state.tracks,
        failed: saved ? state.failed : state.failed + 1,
        downloading: null,
      });
      if (saved && !stillWanted) await (await caches.open(AUDIO_CACHE)).delete(offlineUrl(track.id));
    }
  } finally {
    running = false;
    set({ downloading: null });
  }
}

/** Ao abrir o app: confere o que ainda está no cache e retoma a fila. */
export async function startOffline(): Promise<void> {
  if (!offlineEnabled || !("caches" in window)) return;
  window.addEventListener("online", () => void run());
  try {
    const cache = await caches.open(AUDIO_CACHE);
    const keys = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
    const present = state.tracks.filter((t) => keys.has(offlineUrl(t.id)));
    if (present.length !== state.tracks.length) set({ tracks: present }); // o sistema apagou algo
  } catch {
    /* sem Cache Storage */
  }
  void run();
}

export async function storageUsage(): Promise<{ usage: number; quota: number } | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    return estimate ? { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 } : null;
  } catch {
    return null;
  }
}
