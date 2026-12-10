import { useSyncExternalStore } from "react";

import { previewUrl } from "../api/client";

/** Prévia de versão: 30 s a partir de ~35% da música, sem trocar a fila. */
const PREVIEW_SECONDS = 30;
const START_AT = 0.35;

export interface PreviewSnapshot {
  videoId: string | null;
  loading: boolean;
}

type Host = {
  pause: () => boolean;
  resume: (wasPlaying: boolean) => void;
  volume: () => number;
};

let host: Host | null = null;
let snapshot: PreviewSnapshot = { videoId: null, loading: false };
const listeners = new Set<() => void>();
let audio: HTMLAudioElement | null = null;
let wasPlaying = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;

export function bindPreviewHost(next: Host) {
  host = next;
}

function emit(next: PreviewSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

export function usePreview(): PreviewSnapshot {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}

export async function togglePreview(videoId: string, durationSeconds: number | null): Promise<boolean> {
  if (snapshot.videoId === videoId) {
    await stopPreview();
    return true;
  }
  return startPreview(videoId, durationSeconds);
}

async function startPreview(videoId: string, durationSeconds: number | null): Promise<boolean> {
  const mine = ++generation;
  clearTimer();
  if (snapshot.videoId === null) wasPlaying = host?.pause() ?? false;
  else host?.pause();

  audio?.pause();
  const el = new Audio();
  el.preload = "auto";
  el.volume = host?.volume() ?? 1;
  audio = el;
  emit({ videoId, loading: true });

  const started = await playSlice(el, videoId, durationSeconds, mine);
  if (mine !== generation) return false;
  if (!started || audio !== el) {
    await stopPreview();
    return false;
  }
  emit({ videoId, loading: false });
  timer = setTimeout(() => {
    if (mine === generation) void stopPreview();
  }, PREVIEW_SECONDS * 1000);
  return true;
}

function playSlice(el: HTMLAudioElement, videoId: string, durationSeconds: number | null, mine: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(limit);
      resolve(ok && mine === generation);
    };
    const limit = window.setTimeout(() => finish(false), 45000);
    el.addEventListener("error", () => finish(false), { once: true });
    el.addEventListener(
      "loadedmetadata",
      () => {
        const length = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationSeconds ?? 0;
        if (length) {
          const start = Math.min(length * START_AT, Math.max(0, length - PREVIEW_SECONDS));
          try {
            el.currentTime = start;
          } catch {
            /* aplica no playing */
          }
        }
        void el.play().then(() => finish(true)).catch(() => finish(false));
      },
      { once: true },
    );
    el.src = previewUrl(videoId);
  });
}

/** Para a prévia e devolve a música como estava. */
export async function stopPreview() {
  generation += 1;
  clearTimer();
  const el = audio;
  audio = null;
  if (el) {
    el.pause();
    el.src = "";
  }
  const play = wasPlaying;
  const had = snapshot.videoId !== null;
  wasPlaying = false;
  emit({ videoId: null, loading: false });
  if (had) host?.resume(play);
}

function clearTimer() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
