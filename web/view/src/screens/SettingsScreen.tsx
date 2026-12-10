import { Check, ChevronRight, CloudDownload, Download, LogOut, ShieldCheck, Smartphone, Users } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { api } from "../api/client";
import type { SystemInfo } from "../api/types";
import { canInstallPwa, InstallSheet } from "../components/InstallPrompt";
import { offlineEnabled, removeAllDownloads, storageUsage, useOffline } from "../state/offline";
import { autoplayEnabled, setAutoplayEnabled } from "../state/player";
import { OfflineProgress } from "./OfflineScreen";
import { TopBar } from "../components/Layout";
import { accents, useSettings, type AccentKey } from "../state/settings";
import { useUi } from "../state/ui";
import { formatBytes } from "../utils/format";

const WEB_VERSION = "1.3.0";

export function SettingsScreen() {
  const navigate = useNavigate();
  const { user, isAdmin, accent, setAccent, disconnect, refreshIdentity } = useSettings();
  const { toast } = useUi();
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installOpen, setInstallOpen] = useState(false);
  const [autoplay, setAutoplay] = useState(autoplayEnabled);

  const load = () => {
    api
      .system()
      .then((data) => {
        setInfo(data);
        setError(null);
        if (data.user !== user || (data.role === "admin") !== isAdmin) {
          refreshIdentity(data.user, data.role);
        }
      })
      .catch((err: Error) => setError(err.message));
  };

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 3000);
    return () => window.clearInterval(timer);
    // recarrega enquanto a tela está aberta; identidade entra no próprio load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const storage = info?.storage;
  const used = storage?.total_bytes && storage.free_bytes != null ? 1 - storage.free_bytes / storage.total_bytes : null;

  const cancelQueue = async () => {
    try {
      const { removed } = await api.cancelDownloads();
      toast(`${removed} downloads cancelados`, "success");
      load();
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  return (
    <div className="screen-fill">
      <TopBar title="Ajustes" />
      <div className="pane pad-bottom">
        <div className="settings-pad">
        <div className="profile">
          <div className="avatar lg">{(user || "E")[0].toUpperCase()}</div>
          <div>
            <div className="title">{user || "Escutify"}</div>
            {isAdmin ? (
              <div className="caption" style={{ color: "var(--accent)", display: "flex", gap: 6, alignItems: "center", marginTop: 4 }}>
                <ShieldCheck size={13} /> Administrador
              </div>
            ) : null}
          </div>
        </div>

        {canInstallPwa() ? (
          <button type="button" className="link-row" onClick={() => setInstallOpen(true)}>
            <Smartphone size={22} />
            <span className="row-text">
              <span className="body-strong">Instalar o app no iPhone</span>
              <span className="caption">Ícone na Tela de Início e música com a tela bloqueada</span>
            </span>
            <ChevronRight size={20} color="var(--text-faint)" />
          </button>
        ) : null}
        {installOpen ? <InstallSheet onClose={() => setInstallOpen(false)} /> : null}

        {isAdmin ? (
          <button type="button" className="link-row" onClick={() => navigate("/acessos")}>
            <Users size={22} />
            <span className="row-text">
              <span className="body-strong">Acessos</span>
              <span className="caption">Gerar, revogar e ver o espaço de cada pessoa</span>
            </span>
            <ChevronRight size={20} color="var(--text-faint)" />
          </button>
        ) : null}
        {isAdmin ? (
          <button type="button" className="link-row" onClick={() => navigate("/fila-downloads")}>
            <CloudDownload size={22} />
            <span className="row-text">
              <span className="body-strong">Fila de downloads</span>
              <span className="caption">O que está na fila do servidor e quanto já foi salvo</span>
            </span>
            <ChevronRight size={20} color="var(--text-faint)" />
          </button>
        ) : null}

        <section className="section-card">
          <h3>Reprodução</h3>
          <div className="set-card">
            <label className="switch-row">
              <span className="row-text">
                <span className="body-strong">Reprodução automática</span>
                <span className="caption">Quando a fila acaba, continua com músicas parecidas</span>
              </span>
              <input
                type="checkbox"
                className="switch"
                checked={autoplay}
                onChange={(e) => {
                  setAutoplay(e.target.checked);
                  setAutoplayEnabled(e.target.checked);
                }}
              />
            </label>
          </div>
        </section>

        {offlineEnabled ? <OfflineSection /> : null}

        <section className="section-card">
          <h3>Servidor</h3>
          <div className="set-card">
            {error && !info ? <p className="caption" style={{ color: "var(--danger)", margin: 0 }}>{error}</p> : null}
            <Row
              label="Storagebox"
              value={storage ? (storage.available ? "Montado" : "Não montado — músicas não são salvas") : "…"}
              tone={storage && !storage.available ? "var(--danger)" : undefined}
            />
            <Row label="Músicas salvas" value={info ? `${info.cache.files} · ${formatBytes(info.cache.bytes)}` : "…"} />
            {storage?.free_bytes != null ? (
              <Row
                label="Espaço livre"
                value={`${formatBytes(storage.free_bytes)} de ${formatBytes(storage.total_bytes ?? 0)}`}
                extra={used != null ? <Ring progress={used} /> : null}
              />
            ) : null}
            {info ? <YoutubeRow info={info} /> : <Row label="YouTube" value="…" />}
            <Row label="yt-dlp" value={info ? `${info.ytdlp}${info.js_runtime ? "" : " · sem Deno!"}` : "…"} />
            <Row label="API" value={info ? `v${info.version}` : "…"} />
          </div>
        </section>

        <section className="section-card">
          <h3>Downloads no servidor</h3>
          <div className="set-card">
            {info && info.downloads.active.length === 0 && info.downloads.queued === 0 ? (
              <p className="caption" style={{ margin: 0 }}>Nada baixando agora.</p>
            ) : null}
            {!info && !error ? <p className="caption" style={{ margin: 0 }}>…</p> : null}
            {info?.downloads.active.map((job) => (
              <Row
                key={job.video_id}
                label={job.video_id}
                value={job.progress != null ? `${Math.round(job.progress * 100)}%` : job.state}
                extra={<Ring progress={job.progress} />}
              />
            ))}
            {info && info.downloads.queued > 0 ? (
              <>
                <Row label="Na fila" value={`${info.downloads.queued} músicas`} />
                {/* só o admin cancela a fila do servidor */}
                {isAdmin ? (
                  <button type="button" className="btn-secondary" style={{ alignSelf: "flex-start", width: "auto", padding: "0 16px" }} onClick={cancelQueue}>
                    Cancelar fila
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
        </section>

        <section className="section-card">
          <h3>Cor de destaque</h3>
          <div className="set-card">
            <div className="swatches">
              {(Object.keys(accents) as AccentKey[]).map((key) => {
                const item = accents[key];
                const on = item.key === accent.key;
                return (
                  <button key={key} type="button" className={`swatch-item${on ? " on" : ""}`} onClick={() => setAccent(key)}>
                    <span className={`swatch${on ? " on" : ""}`} style={{ background: item.color }}>
                      {on ? <Check size={18} color={item.ink} strokeWidth={3} /> : null}
                    </span>
                    <span>{item.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="section-card">
          <h3>App</h3>
          <div className="set-card">
            <Row label="Versão web" value={WEB_VERSION} />
            <p className="caption" style={{ margin: 0 }}>
              O player do navegador toca direto do servidor. Baixar para ouvir offline continua no app do celular.
            </p>
            <AppsLink />
          </div>
        </section>

        <button
          type="button"
          className="btn-danger"
          onClick={() => {
            if (!window.confirm("Desconectar? Você vai precisar do token de novo para entrar.")) return;
            disconnect();
            navigate("/", { replace: true });
          }}
        >
          <LogOut size={18} /> Desconectar
        </button>

        <div className="about">
          <img src="/logo.png" alt="" />
          <p className="caption faint" style={{ margin: 0 }}>Escutify · suas playlists, tocando do seu servidor</p>
        </div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, tone, extra }: { label: string; value: string; tone?: string; extra?: ReactNode }) {
  return (
    <div className="kv">
      <span className="k ellipsis">{label}</span>
      {extra}
      <span className="v" style={{ color: tone }}>{value}</span>
    </div>
  );
}

/** Apps de Android e Windows: agora ficam na loja da Cutwise (o download não é mais por aqui). */
const APPS_URL = "https://app.cutwise.site/?app=escutify";

function AppsLink() {
  return (
    <>
      <p className="caption" style={{ margin: 0 }}>
        Os apps para Android e Windows ficam na loja de apps. Depois de instalados, eles se atualizam sozinhos.
      </p>
      <a className="btn-secondary btn-download" href={APPS_URL} target="_blank" rel="noopener noreferrer">
        <Download size={18} />
        Baixar na loja de apps
      </a>
    </>
  );
}

function YoutubeRow({ info }: { info: SystemInfo }) {
  const { youtube } = info;
  const minutes = youtube.last_error_at ? Math.round((Date.now() / 1000 - youtube.last_error_at) / 60) : null;
  const recent = minutes !== null && minutes < 60;
  const value = youtube.fallback_active
    ? `Barrado há ${minutes} min · usando ${youtube.client}`
    : recent
      ? `Barrado há ${minutes} min`
      : "OK";
  return <Row label="YouTube" value={value} tone={recent ? "var(--warning)" : undefined} />;
}

function Ring({ progress, size = 18 }: { progress: number | null; size?: number }) {
  const p = progress == null ? 0.12 : Math.max(0, Math.min(1, progress));
  const stroke = 3;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const mid = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle cx={mid} cy={mid} r={r} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={stroke} />
      <circle
        cx={mid}
        cy={mid}
        r={r}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${c * p} ${c}`}
        transform={`rotate(-90 ${mid} ${mid})`}
      />
    </svg>
  );
}

/** Músicas baixadas no aparelho (só no app instalado no iPhone). */
function OfflineSection() {
  const { tracks, queue } = useOffline();
  const { toast } = useUi();
  const navigate = useNavigate();
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null);

  useEffect(() => {
    void storageUsage().then(setUsage);
  }, [tracks.length]);

  return (
    <section className="section-card">
      <h3>No iPhone</h3>
      <div className="set-card">
        <Row label="Músicas baixadas" value={`${tracks.length}${queue.length ? ` · ${queue.length} na fila` : ""}`} />
        {usage ? (
          <Row label="Espaço usado" value={`${formatBytes(usage.usage)} de ${formatBytes(usage.quota)} disponíveis`} />
        ) : null}
        <OfflineProgress />
        <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
          <button type="button" className="btn-secondary" onClick={() => navigate("/baixadas")}>
            Ver músicas
          </button>
          {tracks.length || queue.length ? (
            <button
              type="button"
              className="btn-secondary"
              style={{ color: "var(--danger)" }}
              onClick={async () => {
                if (!window.confirm("Remover todas as músicas baixadas no iPhone?")) return;
                await removeAllDownloads();
                toast("Músicas removidas do iPhone", "success");
              }}
            >
              Remover tudo
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
