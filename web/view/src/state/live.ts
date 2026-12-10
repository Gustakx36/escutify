import { useMemo, useSyncExternalStore } from "react";

import { api } from "../api/client";
import type { Playlist, Track, TrackStatus } from "../api/types";

/**
 * Tempo real do servidor: cada faixa e cada playlist têm a própria entrada.
 * A sincronização é um GET /api/live — rápido enquanto baixa, lento parado.
 */
export interface Live {
  status: TrackStatus;
  progress: number | null;
  liked: boolean;
}

export interface PlaylistLive {
  cached: number;
  queued: number;
  /** parou o "salvar tudo": a fila some sem o ✓ de concluído */
  stopped?: boolean;
}

type TrackPatch = Partial<Live>;

let trackState: Record<string, TrackPatch> = {};
let playlistState: Record<string, PlaylistLive> = {};
const trackListeners = new Set<() => void>();
const playlistListeners = new Set<() => void>();

function emitTracks() {
  for (const listener of trackListeners) listener();
}

function emitPlaylists() {
  for (const listener of playlistListeners) listener();
}

function subscribeTracks(listener: () => void) {
  trackListeners.add(listener);
  return () => trackListeners.delete(listener);
}

function subscribePlaylists(listener: () => void) {
  playlistListeners.add(listener);
  return () => playlistListeners.delete(listener);
}

function sameTrack(current: TrackPatch | undefined, merged: TrackPatch): boolean {
  return !!current && current.status === merged.status && current.progress === merged.progress && current.liked === merged.liked;
}

function applyTracks(updates: Array<[string, TrackPatch]>, onlyMissing = false) {
  let next: Record<string, TrackPatch> | null = null;
  for (const [id, value] of updates) {
    const current = trackState[id];
    if (onlyMissing && current) continue;
    const merged = { ...current, ...value };
    if (sameTrack(current, merged)) continue;
    next = next ?? { ...trackState };
    next[id] = merged;
  }
  if (next) {
    trackState = next;
    emitTracks();
  }
}

export function patchTrack(id: string, patch: TrackPatch) {
  applyTracks([[id, patch]]);
}

/** Dados de uma tela. O tempo real é mais novo que o cache da tela, exceto "salva". */
export function seedTracks(list: Track[], options: { override?: boolean } = {}) {
  if (options.override) {
    applyTracks(list.map((track) => [track.id, { status: track.status, progress: track.progress, liked: track.liked }]));
    return;
  }
  applyTracks(
    list.filter((track) => track.status !== "cached").map((track) => [track.id, { status: track.status, progress: track.progress, liked: track.liked }]),
    true,
  );
  applyTracks(list.filter((track) => track.status === "cached").map((track) => [track.id, { status: "cached", progress: 1 }]));
}

export function useLive(track: Track): Live {
  const entry = useSyncExternalStore(subscribeTracks, () => trackState[track.id]);
  return useMemo(
    () => ({
      status: entry?.status ?? track.status,
      progress: entry?.progress !== undefined ? entry.progress : track.progress,
      liked: entry?.liked ?? track.liked,
    }),
    [entry, track.status, track.progress, track.liked],
  );
}

export function useTrackState() {
  return useSyncExternalStore(subscribeTracks, () => trackState);
}

export function seedPlaylists(list: Array<Pick<Playlist, "id" | "cached_count"> & { queued?: number }>) {
  let next: Record<string, PlaylistLive> | null = null;
  for (const playlist of list) {
    if (!playlistState[playlist.id]) {
      next = next ?? { ...playlistState };
      next[playlist.id] = { cached: playlist.cached_count, queued: playlist.queued ?? 0 };
    }
  }
  if (next) {
    playlistState = next;
    emitPlaylists();
  }
}

/** A fila do "salvar tudo" mudou agora: a barra aparece sem esperar o próximo ciclo. */
export function setPlaylistQueue(id: string, queued: number, cached?: number) {
  const current = playlistState[id];
  playlistState = {
    ...playlistState,
    [id]: {
      cached: cached ?? current?.cached ?? 0,
      queued,
      stopped: queued > 0 ? undefined : current?.stopped,
    },
  };
  emitPlaylists();
}

export function markStopped(playlistId: string) {
  const current = playlistState[playlistId];
  playlistState = {
    ...playlistState,
    [playlistId]: { cached: current?.cached ?? 0, queued: 0, stopped: true },
  };
  emitPlaylists();
}

const IDLE: PlaylistLive = { cached: 0, queued: 0 };

export function usePlaylistLive(playlist: Pick<Playlist, "id" | "cached_count"> & { queued?: number }): PlaylistLive {
  const entry = useSyncExternalStore(subscribePlaylists, () => playlistState[playlist.id]);
  return entry ?? (playlist.cached_count || playlist.queued ? { cached: playlist.cached_count, queued: playlist.queued ?? 0 } : IDLE);
}

let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let since = 0;
let lastActive = new Set<string>();

export function startLiveSync() {
  if (!running) {
    running = true;
    tick();
  }
}

export function stopLiveSync() {
  running = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

export function nudgeLive() {
  if (!running) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(tick, 300);
}

async function tick() {
  timer = null;
  if (!running) return;
  let busy = false;
  try {
    const data = await api.live(since);
    since = data.now;
    const updates: Array<[string, TrackPatch]> = [];
    const active = new Set<string>();
    const finished = new Set<string>();
    for (const job of data.active) {
      for (const id of job.track_ids) {
        active.add(id);
        updates.push([id, { status: "downloading", progress: job.progress }]);
      }
    }
    for (const job of data.done) {
      for (const id of job.track_ids) {
        if (!active.has(id)) {
          finished.add(id);
          updates.push([id, job.cached ? { status: "cached", progress: 1 } : { status: "ready", progress: null }]);
        }
      }
    }
    const vanished = [...lastActive].filter((id) => !active.has(id) && !finished.has(id));
    lastActive = active;
    applyTracks(updates);
    applyPlaylists(data.playlists);
    if (vanished.length) {
      const statuses = await api.trackStatus(vanished);
      applyTracks(Object.entries(statuses).map(([id, status]) => [id, { status: status.status, progress: status.progress }]));
    }
    busy = data.active.length > 0 || Object.values(data.playlists).some((playlist) => playlist.queued > 0);
  } catch {
    /* sem conexão: tenta no próximo ciclo */
  }
  if (running) timer = setTimeout(tick, busy ? 1500 : 5000);
}

function applyPlaylists(update: Record<string, { cached: number; queued: number }>) {
  let next: Record<string, PlaylistLive> | null = null;
  for (const [id, value] of Object.entries(update)) {
    const current = playlistState[id];
    const stopped = current?.stopped && value.queued === 0 ? true : undefined;
    if (current && current.cached === value.cached && current.queued === value.queued && current.stopped === stopped) continue;
    next = next ?? { ...playlistState };
    next[id] = { ...value, stopped };
  }
  if (next) {
    playlistState = next;
    emitPlaylists();
  }
}
