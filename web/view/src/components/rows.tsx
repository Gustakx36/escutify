import { EllipsisVertical, ListEnd, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, ReactNode, TouchEvent as ReactTouchEvent } from "react";

import type { Playlist, Track } from "../api/types";
import { useLive } from "../state/live";
import { usePlayer } from "../state/player";
import { useUi } from "../state/ui";
import { plural } from "../utils/format";
import { formatDuration } from "../utils/format";
import { LastPlayedCover, LikedCover, PlaylistCover } from "./covers";
import { DownloadRing, SavedLine, ServerBadge, ServerShade } from "./status";

export function Equalizer({ playing }: { playing: boolean }) {
  return (
    <span className={`eq${playing ? " play" : ""}`} aria-hidden>
      <i /><i /><i />
    </span>
  );
}

/** quanto arrastar para valer (depois disso a linha "pesa" e o fundo acende) */
const SWIPE_AT = 76;
const SWIPE_MAX = 128;

/**
 * Arrastar a linha da esquerda para a direita no celular (como no Spotify): por baixo
 * aparece o ícone da fila; passou do ponto e soltou → `onSwipe`. Só gesto claramente
 * horizontal (a rolagem continua normal; `touch-action: pan-y` no CSS).
 */
function useSwipe(onSwipe: () => void, enabled: boolean) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<{ x: number; y: number; dir: "x" | "y" | null; raw: number } | null>(null);
  /** a linha acabou de ser arrastada: ignora o "click" que o navegador pode mandar */
  const swiped = useRef(false);

  const end = (commit: boolean) => {
    const g = gesture.current;
    gesture.current = null;
    if (g?.dir === "x") {
      swiped.current = true;
      window.setTimeout(() => (swiped.current = false), 350);
      if (commit && g.raw >= SWIPE_AT) onSwipe();
    }
    setDragging(false);
    setDx(0);
  };

  const handlers = enabled
    ? {
        onTouchStart: (e: ReactTouchEvent) => {
          if (e.touches.length !== 1) return;
          gesture.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dir: null, raw: 0 };
        },
        onTouchMove: (e: ReactTouchEvent) => {
          const g = gesture.current;
          if (!g) return;
          const ddx = e.touches[0].clientX - g.x;
          const ddy = e.touches[0].clientY - g.y;
          if (!g.dir) {
            if (Math.abs(ddx) < 10 && Math.abs(ddy) < 10) return;
            g.dir = ddx > 0 && Math.abs(ddx) > Math.abs(ddy) * 1.5 ? "x" : "y";
            if (g.dir === "x") setDragging(true);
          }
          if (g.dir !== "x") return;
          g.raw = Math.max(0, ddx);
          const value = g.raw <= SWIPE_AT ? g.raw : SWIPE_AT + (g.raw - SWIPE_AT) * 0.35;
          setDx(Math.min(value, SWIPE_MAX));
        },
        onTouchEnd: () => end(true),
        onTouchCancel: () => end(false),
        onClickCapture: (e: ReactMouseEvent) => {
          if (swiped.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        },
      }
    : {};

  return { dx, dragging, armed: dx >= SWIPE_AT, handlers };
}

export function TrackRow({
  track,
  active,
  playing,
  onPress,
  onMore,
}: {
  track: Track;
  active?: boolean;
  playing?: boolean;
  onPress: () => void;
  onMore?: () => void;
}) {
  const { openVersion, toast } = useUi();
  const { addToQueue } = usePlayer();
  const live = useLive(track);
  const unavailable = live.status === "unavailable";
  const open = () => {
    if (unavailable) openVersion(track);
    else onPress();
  };
  const swipe = useSwipe(() => {
    addToQueue(track);
    toast("Adicionada à fila", "success");
  }, !unavailable);
  const settle = swipe.dragging ? "none" : undefined;
  return (
    <div className={`track-row swipe-row${active ? " active" : ""}`} {...swipe.handlers}>
      <span
        className={`swipe-under${swipe.armed ? " armed" : ""}`}
        style={{ width: swipe.dx, transition: settle }}
        aria-hidden
      >
        <ListEnd
          size={24}
          style={{
            opacity: Math.min(1, swipe.dx / SWIPE_AT),
            transform: `scale(${0.5 + 0.5 * Math.min(1.25, swipe.dx / SWIPE_AT)})`,
          }}
        />
      </span>
      <div className="swipe-body" style={{ transform: swipe.dx ? `translateX(${swipe.dx}px)` : undefined, transition: settle }}>
        <button type="button" className="row-hit" onClick={open}>
          <img
            src={track.image_small ?? track.image ?? "/logo.png"}
            alt=""
            width={50}
            height={50}
            style={{ width: 50, height: 50, borderRadius: 6, objectFit: "cover", background: track.color ?? "#1d2420" }}
          />
          <span className="row-text">
            <span className="title-line">
              {active ? <Equalizer playing={!!playing} /> : null}
              <span className="body-strong ellipsis" style={{ color: active ? "var(--accent)" : undefined }}>
                {track.title}
              </span>
            </span>
            <span className="sub-line">
              {unavailable ? <TriangleAlert size={14} color="var(--warning)" /> : null}
              <ServerBadge track={track} />
              {track.explicit ? <span className="explicit">E</span> : null}
              <span className="caption ellipsis">{track.artist}</span>
            </span>
          </span>
          <span className="dur">{formatDuration(track.duration_ms)}</span>
        </button>
        {onMore ? (
          <button type="button" className="icon-btn" aria-label="Mais opções" onClick={onMore}>
            <EllipsisVertical size={18} color="var(--text-muted)" />
          </button>
        ) : <span style={{ width: 8 }} />}
        <ServerShade status={live.status} progress={live.progress} />
      </div>
    </div>
  );
}

export function PlaylistRow({
  playlist,
  onPress,
  onMore,
}: {
  playlist: Playlist;
  onPress: () => void;
  onMore?: () => void;
}) {
  return (
    <div className="plist-row">
      <button type="button" className="row-hit" onClick={onPress}>
        <PlaylistCover playlist={playlist} size={60} />
        <span className="row-text">
          <span className="body-strong ellipsis">{playlist.name}</span>
          <span className="caption ellipsis">
            Playlist{playlist.owner ? ` · ${playlist.owner}` : ""} · {plural(playlist.track_count, "música", "músicas")}
          </span>
        </span>
      </button>
      <DownloadRing playlist={playlist} />
      {onMore ? (
        <button type="button" className="icon-btn" aria-label="Mais opções" onClick={onMore}>
          <EllipsisVertical size={18} color="var(--text-muted)" />
        </button>
      ) : null}
    </div>
  );
}

// carrossel horizontal: a roda do mouse (vertical) rola em x enquanto houver espaço;
// nas pontas devolve a rolagem para a página
export function Rail({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const delta = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      if ((delta < 0 && el.scrollLeft <= 0) || (delta > 0 && el.scrollLeft >= max - 1)) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  return <div ref={ref} className="rail">{children}</div>;
}

export function Shortcut({ title, cover, onPress, enter = 0 }: { title: string; cover: ReactNode; onPress: () => void; enter?: number }) {
  return (
    <button type="button" className="shortcut enter-x" style={{ animationDelay: `${enter}ms` }} onClick={onPress}>
      {cover}
      <span className="clamp2">{title}</span>
    </button>
  );
}

export function TrackCard({ track, onPress, enter = 0 }: { track: Track; onPress: () => void; enter?: number }) {
  const live = useLive(track);
  return (
    <button type="button" className="track-card enter-x" style={{ animationDelay: `${enter}ms` }} onClick={onPress}>
      <span className="card-art">
        <img
          src={track.image ?? track.image_small ?? "/logo.png"}
          alt=""
          width={132}
          height={132}
          style={{ width: 132, height: 132, borderRadius: 10, objectFit: "cover", background: track.color ?? "#1d2420" }}
        />
        <ServerShade status={live.status} progress={live.progress} />
      </span>
      <div className="body-strong ellipsis">{track.title}</div>
      <div className="caption ellipsis">{track.artist}</div>
    </button>
  );
}

export function PlaylistCard({ playlist, onPress, enter = 0 }: { playlist: Playlist; onPress: () => void; enter?: number }) {
  return (
    <button type="button" className="playlist-card enter-x" style={{ animationDelay: `${enter}ms` }} onClick={onPress}>
      <PlaylistCover playlist={playlist} size={148} radius={10} />
      <div className="body-strong ellipsis">{playlist.name}</div>
      <SavedLine playlist={playlist} />
    </button>
  );
}

export function SpecialRow({
  kind,
  subtitle,
  onPress,
}: {
  kind: "liked" | "last";
  subtitle: string;
  onPress: () => void;
}) {
  return (
    <button type="button" className="row-hit" style={{ width: "100%" }} onClick={onPress}>
      {kind === "liked" ? <LikedCover size={60} /> : <LastPlayedCover size={60} />}
      <span className="row-text">
        <span className="body-strong">{kind === "liked" ? "Músicas curtidas" : "Últimas tocadas"}</span>
        <span className="caption">{subtitle}</span>
      </span>
    </button>
  );
}
