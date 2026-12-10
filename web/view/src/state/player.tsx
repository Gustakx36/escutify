import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { api, playbackUrl } from "../api/client";
import type { PlayerState, Track } from "../api/types";
import { nudgeLive, patchTrack, seedTracks } from "./live";
import { offlinePlayable, offlineUrl } from "./offline";
import { bindPreviewHost } from "./preview";

const VOLUME_KEY = "escutify_volume";
const AUTOPLAY_KEY = "escutify_autoplay";
/** o que está tocando (fila, posição…): sobrevive a fechar a aba e recarregar a página */
export const SESSION_KEY = "escutify_player";
/** fila guardada no máximo com isso de músicas (cabe folgado no localStorage) */
const SESSION_MAX = 400;

interface SavedSession {
  queue: Track[];
  index: number;
  source: PlaySource | null;
  shuffle: boolean;
  repeat: RepeatMode;
  /** segundos na música atual */
  position: number;
  /** estava tocando quando a página fechou: tenta continuar sozinho */
  playing: boolean;
  /** emendadas pela reprodução automática */
  auto: string[];
  /** quando foi guardado (ms, relógio deste aparelho): compara com o do servidor */
  savedAt?: number;
}

function readSession(): SavedSession | null {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as SavedSession | null;
    if (!saved || !Array.isArray(saved.queue) || !saved.queue.length) return null;
    const index = Math.min(Math.max(0, saved.index | 0), saved.queue.length - 1);
    return { ...saved, index, position: Math.max(0, Number(saved.position) || 0) };
  } catch {
    return null;
  }
}

function writeSession(session: SavedSession): SavedSession {
  let { queue, index } = session;
  if (queue.length > SESSION_MAX) {
    const start = Math.max(0, Math.min(index - 50, queue.length - SESSION_MAX));
    queue = queue.slice(start, start + SESSION_MAX);
    index -= start;
  }
  const keep = new Set(queue.map((t) => t.id));
  const trimmed = { ...session, queue, index, auto: session.auto.filter((id) => keep.has(id)), savedAt: Date.now() };
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(trimmed));
  } catch {
    /* sem espaço / modo privado: só não guarda aqui (o servidor guarda) */
  }
  return trimmed;
}

/** de quanto em quanto tempo manda a posição ao servidor enquanto toca */
const SERVER_EVERY_MS = 15_000;

/** "Reprodução automática" (padrão: ligada): quando a fila acaba, continua com as parecidas. */
export function autoplayEnabled(): boolean {
  try {
    return localStorage.getItem(AUTOPLAY_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setAutoplayEnabled(on: boolean) {
  try {
    localStorage.setItem(AUTOPLAY_KEY, on ? "1" : "0");
  } catch {
    /* modo privado: fica só nesta sessão */
  }
}

export interface PlaySource {
  type: "playlist" | "liked" | "search" | "recent" | "library" | "single" | "last" | "offline" | "artist" | "radio";
  id?: string;
  name: string;
}

export type RepeatMode = "off" | "all" | "one";

interface PlayerCtx {
  queue: Track[];
  index: number;
  current: Track | null;
  source: PlaySource | null;
  playing: boolean;
  progress: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  playTracks: (tracks: Track[], start: number, source: PlaySource, shuffled?: boolean) => void;
  playAt: (index: number) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  volume: number;
  muted: boolean;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setLiked: (trackId: string, liked: boolean) => void;
  adoptTrack: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  /** põe no fim da fila (antes das emendadas pela reprodução automática) */
  addToQueue: (track: Track) => void;
}

const Ctx = createContext<PlayerCtx | null>(null);

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  // volta de onde parou (aba fechada / página recarregada)
  const [saved] = useState(readSession);
  const [queue, setQueue] = useState<Track[]>(() => saved?.queue ?? []);
  const [index, setIndex] = useState(() => saved?.index ?? 0);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(() => saved?.position ?? 0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(() => saved?.shuffle ?? false);
  const [repeat, setRepeat] = useState<RepeatMode>(() => saved?.repeat ?? "off");
  const [source, setSource] = useState<PlaySource | null>(() => saved?.source ?? null);
  const [volume, setVolumeState] = useState(() => {
    const stored = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(stored) ? Math.min(1, Math.max(0, stored)) : 1;
  });
  const [muted, setMuted] = useState(false);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  volumeRef.current = volume;
  mutedRef.current = muted;
  const live = useRef({ queue, index, repeat, source, shuffle });
  live.current = { queue, index, repeat, source, shuffle };
  /** ids emendados pela reprodução automática */
  const autoIds = useRef(new Set<string>(saved?.auto ?? []));
  /** busca do rádio em andamento (id da faixa base + promessa) */
  const radioJob = useRef<{ seed: string; done: Promise<boolean> } | null>(null);

  const current = queue[index] ?? null;

  const applyVolume = useCallback((value: number, silent: boolean) => {
    const el = audioRef.current;
    if (el) el.volume = silent ? 0 : value;
  }, []);

  useEffect(() => {
    applyVolume(volume, muted);
  }, [applyVolume, volume, muted]);

  useEffect(() => {
    bindPreviewHost({
      pause: () => {
        const el = audioRef.current;
        const was = !!el && !el.paused;
        el?.pause();
        return was;
      },
      resume: (wasPlaying) => {
        const el = audioRef.current;
        if (wasPlaying && el) void el.play();
      },
      volume: () => (mutedRef.current ? 0 : volumeRef.current),
    });
  }, []);

  // ── estado que sobrevive a fechar/recarregar (aqui e no servidor) ──────────────
  /** posição guardada da música atual, até o <audio> carregar */
  const resumeAt = useRef(saved?.position ?? 0);
  const savedAt = useRef(0);
  /** a página está fechando: o "pause" que o navegador manda não é a pessoa pausando */
  const unloading = useRef(false);
  /** a pessoa já mexeu no player nesta abertura (o estado do servidor não passa por cima) */
  const touched = useRef(false);
  /** já conferiu o servidor na abertura: antes disso não manda nada (não apaga o de lá) */
  const serverReady = useRef(false);
  const serverAt = useRef(0);
  const serverTimer = useRef<number | undefined>(undefined);

  const pushServer = useCallback((session: SavedSession, keepalive: boolean) => {
    window.clearTimeout(serverTimer.current);
    serverAt.current = Date.now();
    const repeatMode = session.repeat;
    void api
      .savePlayerState(
        {
          track_ids: session.queue.map((t) => t.id),
          index: session.index,
          position: Math.round(session.position * 10) / 10,
          playing: session.playing,
          source: session.source,
          shuffle: session.shuffle,
          repeat: repeatMode,
          auto_ids: session.auto,
          device: "web",
        },
        keepalive,
      )
      .catch(() => undefined);
  }, []);

  /**
   * Guarda o estado: no aparelho sempre; no servidor conforme `mode` —
   * "now" (mudou música/fila/pausou: manda em ~1 s), "soft" (tocando: no máximo a cada
   * 15 s), "unload" (saindo da aba/fechando: manda já, com keepalive).
   */
  const persist = useCallback(
    (mode: "now" | "soft" | "unload" = "now") => {
      const { queue: q, index: i, repeat: rep, source: src, shuffle: shuf } = live.current;
      if (!q.length) return;
      const el = audioRef.current;
      // antes de tocar de novo depois de abrir, o <audio> ainda está em 0: vale a posição guardada
      const position = el && el.src && el.readyState > 0 ? el.currentTime : resumeAt.current;
      const session = writeSession({
        queue: q,
        index: i,
        source: src,
        shuffle: shuf,
        repeat: rep,
        position,
        playing: !!el && !el.paused && !el.ended,
        auto: [...autoIds.current],
      });
      if (!serverReady.current) return;
      if (mode === "unload") pushServer(session, true);
      else if (mode === "soft") {
        if (Date.now() - serverAt.current > SERVER_EVERY_MS) pushServer(session, false);
      } else {
        window.clearTimeout(serverTimer.current);
        serverTimer.current = window.setTimeout(() => pushServer(session, false), 1000);
      }
    },
    [pushServer],
  );

  useEffect(() => {
    persist("now");
  }, [queue, index, source, shuffle, repeat, persist]);

  useEffect(() => {
    const flush = () => {
      persist("unload");
      unloading.current = true;
    };
    const onHidden = () => document.visibilityState === "hidden" && persist("unload");
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [persist]);

  /** Deixa a música pronta no <audio> na posição `resumeAt` (sem contar como "tocou"). */
  const prepare = useCallback((track: Track, autoplay: boolean) => {
    const el = audioRef.current;
    if (!el) return;
    el.src = offlinePlayable(track.id) ? offlineUrl(track.id) : playbackUrl(track.id);
    el.volume = mutedRef.current ? 0 : volumeRef.current;
    const preparedSrc = el.src;
    el.addEventListener(
      "loadedmetadata",
      () => {
        // escolheu outra música antes de tocar esta: não mexe
        if (el.src !== preparedSrc) return;
        // resumeAt: a posição guardada, ou onde a pessoa arrastou a barra antes de dar play
        const target = resumeAt.current;
        if (target > 0 && Number.isFinite(el.duration) && target < el.duration - 1) el.currentTime = target;
      },
      { once: true },
    );
    seedTracks([track]);
    if (autoplay) el.play().catch(() => setPlaying(false));
  }, []);

  /** Estado vindo do servidor (outro aparelho, ou este navegador sem nada guardado). */
  const applyRemote = useCallback(
    (remote: PlayerState) => {
      const track = remote.tracks[remote.index];
      if (!track) return;
      const src = (remote.source as PlaySource | null) ?? null;
      autoIds.current = new Set(remote.auto_ids);
      resumeAt.current = remote.position;
      live.current = { queue: remote.tracks, index: remote.index, repeat: remote.repeat, source: src, shuffle: remote.shuffle };
      setQueue(remote.tracks);
      setIndex(remote.index);
      setSource(src);
      setShuffle(remote.shuffle);
      setRepeat(remote.repeat);
      setProgress(remote.position);
      seedTracks(remote.tracks);
      // de outro aparelho: fica pronta e pausada (não sai tocando em dois lugares)
      prepare(track, false);
    },
    [prepare],
  );

  // abertura da página: na hora, o que este navegador guardou (se estava tocando, tenta
  // continuar — o navegador pode exigir um toque: aí fica pausada, um toque no play
  // continua); depois confere o servidor e, se lá estiver mais novo, vale o de lá
  useEffect(() => {
    const track = saved?.queue[saved.index];
    if (track) prepare(track, saved.playing);
    let cancelled = false;
    api
      .playerState()
      .then((remote) => {
        if (cancelled || touched.current || !remote?.tracks.length) return;
        if (remote.updated_at * 1000 > (saved?.savedAt ?? 0) + 1000) applyRemote(remote);
      })
      .catch(() => undefined)
      .finally(() => {
        if (cancelled) return;
        serverReady.current = true;
        persist("now");
      });
    return () => {
      cancelled = true;
    };
    // só na abertura da página
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadAndPlay = useCallback(async (track: Track, playlistId?: string) => {
    const el = audioRef.current;
    if (!el) return;
    // baixada no aparelho (app instalado no iPhone): toca do cache, mesmo sem internet
    el.src = offlinePlayable(track.id) ? offlineUrl(track.id) : playbackUrl(track.id);
    el.volume = mutedRef.current ? 0 : volumeRef.current;
    // play() logo após trocar o src, antes de qualquer outra coisa: com a tela bloqueada
    // (PWA no iPhone) é isso que mantém a fila andando quando a música acaba
    const started = el.play();
    resumeAt.current = 0;
    setProgress(0);
    seedTracks([track]);
    nudgeLive();
    try {
      await started;
      setPlaying(true);
      void api.played(track.id, playlistId);
    } catch {
      setPlaying(false);
    }
  }, []);

  const playTracks = useCallback(
    (tracks: Track[], start: number, nextSource: PlaySource, shuffled = false) => {
      touched.current = true;
      const playable = tracks.filter((t) => t.status !== "unavailable");
      const base = playable.length ? playable : tracks;
      if (!base.length) return;
      const startTrack = tracks[start] ?? base[0];
      let list = base;
      let idx = Math.max(0, base.indexOf(startTrack));
      if (idx < 0) idx = 0;
      if (shuffled) {
        const first = base[idx];
        const rest = base.filter((_, i) => i !== idx);
        for (let i = rest.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [rest[i], rest[j]] = [rest[j], rest[i]];
        }
        list = [first, ...rest];
        idx = 0;
        setShuffle(true);
      }
      autoIds.current.clear();
      setSource(nextSource);
      setQueue(list);
      setIndex(idx);
      void loadAndPlay(list[idx], nextSource.type === "playlist" ? nextSource.id : undefined);
    },
    [loadAndPlay],
  );

  const playAt = useCallback(
    (nextIndex: number) => {
      touched.current = true;
      const track = live.current.queue[nextIndex];
      if (!track) return;
      setIndex(nextIndex);
      const src = live.current.source;
      void loadAndPlay(track, src?.type === "playlist" ? src.id : undefined);
    },
    [loadAndPlay],
  );

  const next = useCallback(() => {
    const { queue: q, index: i, repeat: rep } = live.current;
    if (!q.length) return;
    if (rep === "one") {
      const el = audioRef.current;
      if (el) {
        el.currentTime = 0;
        void el.play();
      }
      return;
    }
    if (i + 1 < q.length) {
      playAt(i + 1);
      return;
    }
    if (rep === "all") {
      playAt(0);
      return;
    }
    // fim da fila: se o rádio ainda está chegando, espera e continua com ele
    const job = radioJob.current;
    if (job && job.seed === q[i]?.id) {
      void job.done.then((grew) => {
        if (grew && live.current.index === i) playAt(i + 1);
        else setPlaying(false);
      });
      return;
    }
    setPlaying(false);
  }, [playAt]);

  const prev = useCallback(() => {
    const el = audioRef.current;
    if (el && el.currentTime > 3) {
      el.currentTime = 0;
      return;
    }
    const i = live.current.index;
    if (i > 0) playAt(i - 1);
  }, [playAt]);

  const toggle = useCallback(() => {
    touched.current = true;
    const el = audioRef.current;
    if (!el || !live.current.queue.length) return;
    if (el.paused) void el.play();
    else el.pause();
  }, []);

  const seek = useCallback((seconds: number) => {
    touched.current = true;
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = seconds;
    resumeAt.current = seconds;
    setProgress(seconds);
  }, []);

  const setVolume = useCallback((next: number) => {
    const value = Math.min(1, Math.max(0, next));
    setVolumeState(value);
    setMuted(value === 0);
    localStorage.setItem(VOLUME_KEY, String(value));
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((value) => !value);
  }, []);

  const toggleShuffle = useCallback(() => setShuffle((v) => !v), []);
  const cycleRepeat = useCallback(() => {
    setRepeat((v) => (v === "off" ? "all" : v === "all" ? "one" : "off"));
  }, []);

  const setLiked = useCallback((trackId: string, liked: boolean) => {
    setQueue((q) => q.map((t) => (t.id === trackId ? { ...t, liked } : t)));
    patchTrack(trackId, { liked });
  }, []);

  const adoptTrack = useCallback((track: Track) => {
    seedTracks([track], { override: true });
    setQueue((q) => q.map((item) => (item.id === track.id ? { ...item, ...track } : item)));
    if (live.current.queue[live.current.index]?.id === track.id) {
      const src = live.current.source;
      void loadAndPlay(track, src?.type === "playlist" ? src.id : undefined);
    }
  }, [loadAndPlay]);

  const addToQueue = useCallback(
    (track: Track) => {
      const { queue: q, index: i } = live.current;
      touched.current = true;
      if (!q.length) {
        playTracks([track], 0, { type: "single", name: track.title });
        return;
      }
      // como no Spotify: o que você põe na fila toca antes das emendadas automaticamente
      const firstAuto = q.findIndex((t, at) => at > i && autoIds.current.has(t.id));
      const at = firstAuto >= 0 ? firstAuto : q.length;
      const nextQueue = [...q.slice(0, at), track, ...q.slice(at)];
      live.current = { ...live.current, queue: nextQueue };
      setQueue(nextQueue);
    },
    [playTracks],
  );

  // Reprodução automática: tocando a última da fila, sem repetir → já emenda o "rádio"
  // dela (parecidas do YouTube Music). Busca ANTES de acabar: no iPhone com a tela
  // bloqueada a próxima precisa estar pronta quando a música termina.
  useEffect(() => {
    if (!current || index !== queue.length - 1 || repeat !== "off" || !autoplayEnabled()) return;
    if (!navigator.onLine || radioJob.current?.seed === current.id) return;
    const seed = current;
    const done = api
      .radio(seed.id)
      .then((radio) => {
        const { queue: q, index: i } = live.current;
        // a fila mudou enquanto buscava: deixa quieto
        if (q[i]?.id !== seed.id || i !== q.length - 1) return false;
        const have = new Set(q.map((t) => t.id));
        const extra = radio.tracks.filter((t) => t.status !== "unavailable" && !have.has(t.id)).slice(0, 25);
        if (!extra.length) return false;
        seedTracks(extra);
        for (const t of extra) autoIds.current.add(t.id);
        const nextQueue = [...q, ...extra];
        live.current = { ...live.current, queue: nextQueue };
        setQueue(nextQueue);
        return true;
      })
      .catch(() => false)
      .finally(() => {
        if (radioJob.current?.seed === seed.id) radioJob.current = null;
      });
    radioJob.current = { seed: seed.id, done };
  }, [current, index, queue.length, repeat]);

  const removeFromQueue = useCallback((at: number) => {
    setQueue((q) => q.filter((_, i) => i !== at));
    setIndex((i) => {
      if (at < i) return i - 1;
      if (at === i) return Math.min(i, Math.max(0, live.current.queue.length - 2));
      return i;
    });
  }, []);

  // Tela bloqueada / Central de Controle / fone: capa, título e botões (Media Session)
  useEffect(() => {
    const session = "mediaSession" in navigator ? navigator.mediaSession : null;
    if (!session) return;
    if (!current) {
      session.metadata = null;
      return;
    }
    const artwork = [
      current.image_small && { src: current.image_small, sizes: "120x120" },
      current.image && { src: current.image, sizes: "300x300" },
      current.image_large && { src: current.image_large, sizes: "640x640" },
    ].filter((a): a is { src: string; sizes: string } => !!a);
    session.metadata = new MediaMetadata({
      title: current.title,
      artist: current.artist,
      album: current.album ?? source?.name ?? "",
      artwork,
    });
  }, [current, source]);

  useEffect(() => {
    const session = "mediaSession" in navigator ? navigator.mediaSession : null;
    if (!session) return;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => void audioRef.current?.play()],
      ["pause", () => audioRef.current?.pause()],
      ["nexttrack", () => next()],
      ["previoustrack", () => prev()],
      ["seekto", (details) => {
        if (details.seekTime != null) seek(details.seekTime);
      }],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        /* ação não suportada neste navegador */
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null);
        } catch {
          /* idem */
        }
      }
    };
  }, [next, prev, seek]);

  useEffect(() => {
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }, [playing]);

  // barra de progresso da tela bloqueada (atualiza a cada ~5 s, o sistema interpola)
  const positionAt = useRef(0);
  const updatePosition = useCallback((force = false) => {
    const el = audioRef.current;
    if (!el || !("mediaSession" in navigator) || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const now = Date.now();
    if (!force && now - positionAt.current < 5000) return;
    positionAt.current = now;
    try {
      navigator.mediaSession.setPositionState({
        duration: el.duration,
        position: Math.min(el.currentTime, el.duration),
        playbackRate: el.playbackRate || 1,
      });
    } catch {
      /* posição fora do intervalo durante a troca de faixa */
    }
  }, []);

  const value = useMemo(
    () => ({
      queue,
      index,
      current,
      source,
      playing,
      progress,
      duration,
      shuffle,
      repeat,
      playTracks,
      playAt,
      toggle,
      next,
      prev,
      seek,
      volume,
      muted,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setLiked,
      adoptTrack,
      removeFromQueue,
      addToQueue,
    }),
    [
      queue,
      index,
      current,
      source,
      playing,
      progress,
      duration,
      shuffle,
      repeat,
      volume,
      muted,
      playTracks,
      playAt,
      toggle,
      next,
      prev,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setLiked,
      adoptTrack,
      removeFromQueue,
      addToQueue,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <audio
        ref={audioRef}
        className="hidden-audio"
        preload="none"
        onTimeUpdate={() => {
          const el = audioRef.current;
          if (el) setProgress(el.currentTime);
          updatePosition();
          // posição guardada a cada ~3 s (aba fechada de repente volta quase do mesmo ponto)
          if (Date.now() - savedAt.current > 3000) {
            savedAt.current = Date.now();
            persist("soft");
          }
        }}
        onLoadedMetadata={() => {
          const el = audioRef.current;
          if (el) setDuration(el.duration || 0);
          updatePosition(true);
        }}
        onSeeked={() => updatePosition(true)}
        onPlay={() => {
          setPlaying(true);
          persist();
        }}
        onPause={() => {
          setPlaying(false);
          if (!unloading.current) persist();
        }}
        onEnded={() => next()}
      />
    </Ctx.Provider>
  );
}

export function usePlayer() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("PlayerProvider");
  return ctx;
}
