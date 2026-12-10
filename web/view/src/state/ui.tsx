import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

import type { Playlist, Track } from "../api/types";
import { closeLayer, openLayer } from "../lib/backLayers";
import type { PlaySource } from "./player";

export type ToastTone = "success" | "error" | "info";

export interface NamePrompt {
  title: string;
  initial: string;
  confirmLabel: string;
  keepLabel?: string;
  resolve: (answer: { name: string } | { keep: true } | null) => void;
}

interface UiCtx {
  toast: (message: string, tone?: ToastTone) => void;
  message: { text: string; tone: ToastTone } | null;
  dismissToast: () => void;
  trackMenu: { track: Track; source: PlaySource } | null;
  openTrack: (track: Track, source: PlaySource) => void;
  closeTrack: () => void;
  playlistMenu: Playlist | null;
  openPlaylist: (playlist: Playlist) => void;
  closePlaylist: () => void;
  addOpen: boolean;
  setAddOpen: (open: boolean) => void;
  playerOpen: boolean;
  /** `navigating`: fecha porque vai abrir outra página (não mexe no histórico) */
  setPlayerOpen: (open: boolean, options?: { navigating?: boolean }) => void;
  queueOpen: boolean;
  setQueueOpen: (open: boolean) => void;
  versionTrack: Track | null;
  openVersion: (track: Track) => void;
  closeVersion: () => void;
  askName: (opts: Omit<NamePrompt, "resolve">) => Promise<{ name: string } | { keep: true } | null>;
  namePrompt: NamePrompt | null;
  settleName: (answer: { name: string } | { keep: true } | null) => void;
}

const Ctx = createContext<UiCtx | null>(null);

export function UiProvider({ children }: { children: React.ReactNode }) {
  const [message, setMessage] = useState<UiCtx["message"]>(null);
  const [trackMenu, setTrackMenu] = useState<UiCtx["trackMenu"]>(null);
  const [playlistMenu, setPlaylistMenu] = useState<Playlist | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [playerOpen, setPlayerOpenState] = useState(false);
  const [queueOpen, setQueueOpenState] = useState(false);
  const [versionTrack, setVersionTrack] = useState<Track | null>(null);
  // telas por cima da página: o "voltar" do Android/navegador fecha a de cima (lib/backLayers)
  const layers = useRef({ player: null as number | null, queue: null as number | null, version: null as number | null });
  const [namePrompt, setNamePrompt] = useState<NamePrompt | null>(null);

  const setPlayerOpen = useCallback((open: boolean, options?: { navigating?: boolean }) => {
    const ids = layers.current;
    if (open) {
      if (ids.player === null) {
        ids.player = openLayer(() => {
          // voltar com o player aberto: fecha ele e o que estiver por cima
          ids.player = ids.queue = ids.version = null;
          setPlayerOpenState(false);
          setQueueOpenState(false);
          setVersionTrack(null);
        });
      }
      setPlayerOpenState(true);
      return;
    }
    // fila/versão abertas por cima do player fecham junto (closeLayer tira as de cima)
    closeLayer(ids.player, options?.navigating);
    if (ids.version !== null && (ids.player === null || ids.version < ids.player)) {
      closeLayer(ids.version, options?.navigating);
    }
    ids.player = ids.queue = ids.version = null;
    setPlayerOpenState(false);
    setQueueOpenState(false);
    setVersionTrack(null);
  }, []);

  const setQueueOpen = useCallback((open: boolean) => {
    const ids = layers.current;
    if (open) {
      if (ids.queue === null) {
        ids.queue = openLayer(() => {
          ids.queue = null;
          setQueueOpenState(false);
        });
      }
    } else {
      closeLayer(ids.queue);
      ids.queue = null;
    }
    setQueueOpenState(open);
  }, []);

  const openVersion = useCallback((track: Track) => {
    const ids = layers.current;
    if (ids.version === null) {
      ids.version = openLayer(() => {
        ids.version = null;
        setVersionTrack(null);
      });
    }
    setVersionTrack(track);
  }, []);

  const closeVersion = useCallback(() => {
    closeLayer(layers.current.version);
    layers.current.version = null;
    setVersionTrack(null);
  }, []);

  const toast = useCallback((text: string, tone: ToastTone = "info") => {
    setMessage({ text, tone });
    window.setTimeout(() => setMessage((cur) => (cur?.text === text ? null : cur)), 3200);
  }, []);

  const askName = useCallback((opts: Omit<NamePrompt, "resolve">) => {
    return new Promise<{ name: string } | { keep: true } | null>((resolve) => {
      setNamePrompt({ ...opts, resolve });
    });
  }, []);

  const settleName = useCallback((answer: { name: string } | { keep: true } | null) => {
    setNamePrompt((cur) => {
      cur?.resolve(answer);
      return null;
    });
  }, []);

  const value = useMemo<UiCtx>(
    () => ({
      toast,
      message,
      dismissToast: () => setMessage(null),
      trackMenu,
      openTrack: (track, source) => setTrackMenu({ track, source }),
      closeTrack: () => setTrackMenu(null),
      playlistMenu,
      openPlaylist: setPlaylistMenu,
      closePlaylist: () => setPlaylistMenu(null),
      addOpen,
      setAddOpen,
      playerOpen,
      setPlayerOpen,
      queueOpen,
      setQueueOpen,
      versionTrack,
      openVersion,
      closeVersion,
      askName,
      namePrompt,
      settleName,
    }),
    [toast, message, trackMenu, playlistMenu, addOpen, playerOpen, setPlayerOpen, queueOpen, setQueueOpen, versionTrack, openVersion, closeVersion, askName, namePrompt, settleName],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUi() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("UiProvider");
  return ctx;
}
