import { ChevronDown, Disc3, EllipsisVertical, Heart, ListMusic, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { api, isAppleMobile } from "../api/client";
import { SourceChip } from "../components/status";
import type { Track } from "../api/types";
import { useLive } from "../state/live";
import { usePlayer } from "../state/player";
import { trackArtists, useOpenArtist } from "../lib/artist";
import { useUi } from "../state/ui";
import { formatClock } from "../utils/format";

export function NowPlayingScreen({ onClose }: { onClose: () => void }) {
  const player = usePlayer();
  if (!player.current) {
    return (
      <div className="screen-fill" style={{ alignItems: "center", justifyContent: "center" }}>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar"><ChevronDown size={28} /></button>
        <p className="caption">Nada tocando.</p>
      </div>
    );
  }
  return <NowPlayingBody track={player.current} onClose={onClose} />;
}

function NowPlayingBody({ track, onClose }: { track: Track; onClose: () => void }) {
  const { toast, openTrack, openVersion, setQueueOpen, setPlayerOpen } = useUi();
  const player = usePlayer();
  const current = track;
  const live = useLive(current);
  const dur = player.duration || (current.duration_ms ?? 0) / 1000;
  const ratio = dur > 0 ? Math.min(1, player.progress / dur) : 0;
  const level = player.muted ? 0 : player.volume;
  const VolumeIcon = level === 0 ? VolumeX : level < 0.5 ? Volume1 : Volume2;
  const openArtist = useOpenArtist();
  const artists = trackArtists(current);

  const like = async () => {
    try {
      const res = await api.like(current.id, !current.liked);
      player.setLiked(current.id, res.liked);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  return (
    <div className="np" style={{ ["--hero" as string]: current.color ?? "var(--accent-deep)" }}>
      <div className="np-top">
        <button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose}>
          <ChevronDown size={28} />
        </button>
        <div className="center">
          <div className="overline">Tocando de</div>
          <div className="body-strong ellipsis">{player.source?.name ?? "Escutify"}</div>
        </div>
        <button type="button" className="icon-btn" aria-label="Mais" onClick={() => openTrack(current, player.source ?? { type: "single", name: current.title })}>
          <EllipsisVertical size={22} />
        </button>
      </div>

      <div className="np-art-wrap">
        <img
          src={current.image_large ?? current.image ?? "/logo.png"}
          alt=""
          className={`np-art${player.playing ? " playing" : " paused"}`}
        />
      </div>

      <div>
        <div className="np-title-row">
          <div className="grow">
            <TitleTip title={current.title} />
            <p className="subtitle muted ellipsis">
              {artists.length ? artists.map((a, i) => (
                <span key={`${a.id ?? a.name}-${i}`}>
                  {i > 0 ? ", " : ""}
                  <button
                    type="button"
                    style={{ background: "none", border: 0, padding: 0, color: "inherit", font: "inherit", cursor: "pointer" }}
                    onClick={() => {
                      // vai para a página do artista: fecha sem "voltar" o histórico
                      setPlayerOpen(false, { navigating: true });
                      void openArtist(a);
                    }}
                  >
                    {a.name}
                  </button>
                </span>
              )) : current.artist}
            </p>
          </div>
          <button type="button" className="icon-btn heart" aria-label="Curtir" onClick={like} key={current.liked ? "on" : "off"}>
            <Heart size={26} fill={current.liked ? "var(--accent)" : "none"} color={current.liked ? "var(--accent)" : "currentColor"} />
          </button>
        </div>
        <SourceChip track={{ ...current, status: live.status, progress: live.progress }} />
        <input
          className="seek"
          type="range"
          min={0}
          max={dur || 0}
          step={0.25}
          value={Math.min(player.progress, dur || 0)}
          style={{ ["--p" as string]: `${ratio * 100}%` }}
          onChange={(e) => player.seek(Number(e.target.value))}
          aria-label="Posição"
        />
        <div className="np-times">
          <span className="caption">{formatClock(player.progress)}</span>
          <span className="caption">{formatClock(dur)}</span>
        </div>
        {/* iPhone: o volume do site é ignorado pelo iOS (só os botões laterais) */}
        {isAppleMobile ? null : <div className="np-volume">
          <button type="button" className="icon-btn" aria-label={player.muted ? "Ativar som" : "Silenciar"} onClick={player.toggleMute}>
            <VolumeIcon size={20} />
          </button>
          <input
            className="seek"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={level}
            style={{ ["--p" as string]: `${level * 100}%` }}
            onChange={(e) => player.setVolume(Number(e.target.value))}
            aria-label="Volume"
          />
        </div>}
        <div className="np-controls">
          <button type="button" className="icon-btn" aria-label="Aleatório" onClick={player.toggleShuffle} style={{ color: player.shuffle ? "var(--accent)" : undefined }}>
            <Shuffle size={22} />
          </button>
          <button type="button" className="icon-btn" aria-label="Anterior" onClick={player.prev}><SkipBack size={30} fill="currentColor" /></button>
          <button type="button" className="np-play" aria-label={player.playing ? "Pausar" : "Tocar"} onClick={player.toggle}>
            {player.playing ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" style={{ marginLeft: 3 }} />}
          </button>
          <button type="button" className="icon-btn" aria-label="Próxima" onClick={player.next}><SkipForward size={30} fill="currentColor" /></button>
          <button type="button" className="icon-btn" aria-label="Repetir" onClick={player.cycleRepeat} style={{ color: player.repeat !== "off" ? "var(--accent)" : undefined }}>
            {player.repeat === "one" ? <Repeat1 size={22} /> : <Repeat size={22} />}
          </button>
        </div>
        <div className="np-bottom">
          <button
            type="button"
            className="icon-btn"
            aria-label="Escolher versão"
            onClick={() => openVersion(current)}
          >
            <Disc3 size={21} color={current.match && !current.match.confident ? "var(--warning)" : "var(--text-muted)"} />
          </button>
          <button type="button" className="icon-btn" aria-label="Fila" onClick={() => setQueueOpen(true)}>
            <ListMusic size={21} color="var(--text-muted)" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Nome da música (cortado com "…" se for comprido): tocar mostra o nome inteiro num balãozinho. */
function TitleTip({ title }: { title: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => setOpen(false), [title]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => setOpen(false), 3500);
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", away);
    };
  }, [open]);

  return (
    <div className="np-title" ref={ref}>
      <h1 className="display ellipsis" style={{ fontSize: "1.45rem" }} onClick={() => setOpen((v) => !v)}>
        {title}
      </h1>
      <span className={`title-tip${open ? " show" : ""}`} role="tooltip" aria-hidden={!open}>
        {title}
      </span>
    </div>
  );
}
