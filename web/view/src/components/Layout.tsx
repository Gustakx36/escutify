import { ChevronLeft, House, LibraryBig, Pause, Play, Search, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { isAppleMobile } from "../api/client";
import { usePlayer } from "../state/player";
import { useAccent } from "../state/settings";
import { useUi } from "../state/ui";

const TABS = [
  { to: "/", label: "Início", icon: House },
  { to: "/buscar", label: "Buscar", icon: Search },
  { to: "/biblioteca", label: "Biblioteca", icon: LibraryBig },
] as const;

const TAB_KEY = "escutify_tab";

function rootTab(pathname: string): string | null {
  if (pathname === "/") return "/";
  if (pathname.startsWith("/buscar")) return "/buscar";
  if (pathname.startsWith("/biblioteca")) return "/biblioteca";
  if (pathname.startsWith("/catalog")) return "/buscar";
  return null;
}

function useKeyboardClass() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      const keyboard = window.innerHeight - vv.height > 140;
      document.documentElement.classList.toggle("kb", keyboard);
    };
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
      document.documentElement.classList.remove("kb");
    };
  }, []);
}

export function Frame({ children, dock, overlay }: { children: ReactNode; dock?: boolean; overlay?: boolean }) {
  const { current } = usePlayer();
  const loc = useLocation();
  useKeyboardClass();
  const showMini = Boolean(dock && current && loc.pathname !== "/tocando");
  return (
    <div className="stage">
      <div className={`phone${showMini ? " has-mini" : ""}${overlay ? " is-overlay" : ""}`}>{children}</div>
    </div>
  );
}

export function AppLayout() {
  const { pathname } = useLocation();
  return (
    <Frame dock>
      <div className="phone-body" key={pathname}>
        <Outlet />
      </div>
      <Chrome />
    </Frame>
  );
}

export function OverlayLayout() {
  return (
    <Frame dock overlay>
      <div className="phone-body">
        <Outlet />
      </div>
      <Chrome />
    </Frame>
  );
}

function Chrome() {
  const { current, playing, toggle, next, prev, progress, duration, volume, muted, setVolume, toggleMute } = usePlayer();
  const { setPlayerOpen } = useUi();
  const accent = useAccent();
  const loc = useLocation();
  const ratio = duration > 0 ? Math.min(1, progress / duration) : 0;
  const level = muted ? 0 : volume;
  const VolumeIcon = level === 0 ? VolumeX : level < 0.5 ? Volume1 : Volume2;
  const openPlayer = () => setPlayerOpen(true);
  const rooted = rootTab(loc.pathname);
  if (rooted) sessionStorage.setItem(TAB_KEY, rooted);
  const tab = rooted ?? sessionStorage.getItem(TAB_KEY) ?? "/";

  return (
    <div className="chrome">
      <div className="dock">
        <div className="chrome-fade" />
        {current ? (
          <div
            className="mini-player"
            style={{ background: `color-mix(in srgb, ${current.color ?? accent.deep} 42%, var(--bg))` }}
            onClick={openPlayer}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && openPlayer()}
          >
            <span className="mini-meta">
              <img src={current.image_small ?? current.image ?? "/logo.png"} alt="" className="mini-art" />
              <span className="mini-text">
                <span className="body-strong ellipsis" style={{ display: "block" }}>{current.title}</span>
                <span className="caption ellipsis" style={{ display: "block" }}>{current.artist}</span>
              </span>
            </span>
            <span className="transport">
              <button type="button" className="icon-btn desk-only" aria-label="Anterior" onClick={(e) => { e.stopPropagation(); prev(); }}>
                <SkipBack size={20} fill="currentColor" />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={playing ? "Pausar" : "Tocar"}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle();
                }}
              >
                {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
              </button>
              <button type="button" className="icon-btn desk-only" aria-label="Próxima" onClick={(e) => { e.stopPropagation(); next(); }}>
                <SkipForward size={20} fill="currentColor" />
              </button>
              {/* iPhone: o volume do site é ignorado pelo iOS (só os botões laterais) */}
              {isAppleMobile ? null : <span className="mini-volume" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="icon-btn" aria-label={muted ? "Ativar som" : "Silenciar"} onClick={toggleMute}>
                  <VolumeIcon size={18} />
                </button>
                <input
                  className="seek"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={level}
                  style={{ ["--p" as string]: `${level * 100}%` }}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  aria-label="Volume"
                />
              </span>}
            </span>
            <span className="mini-progress"><span style={{ width: `${ratio * 100}%` }} /></span>
          </div>
        ) : null}
        <nav className="tab-bar">
          {TABS.map(({ to, label, icon: Icon }) => {
            const on = tab === to;
            return (
              <NavLink key={to} to={to} className={`tab-item${on ? " active" : ""}`}>
                <Icon size={25} strokeWidth={on ? 2.4 : 2} />
                <span>{label}</span>
                <span className="tab-dot" />
              </NavLink>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

export function TopBar({ title, right, onBack }: { title?: string; right?: ReactNode; onBack?: () => void }) {
  const navigate = useNavigate();
  return (
    <div className="topbar">
      <button type="button" className="icon-btn" aria-label="Voltar" onClick={onBack ?? (() => navigate(-1))}>
        <ChevronLeft size={26} />
      </button>
      <h1 className="ellipsis">{title}</h1>
      <div className="slot">{right}</div>
    </div>
  );
}
