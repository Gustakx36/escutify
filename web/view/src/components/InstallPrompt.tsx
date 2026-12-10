import { Ellipsis, Share, Smartphone, SquarePlus } from "lucide-react";
import { useEffect, useState } from "react";

import { isAppleMobile } from "../api/client";

// O iOS não deixa site nenhum instalar o PWA sozinho (não existe o "instalar" do Android):
// o que dá é mostrar o caminho do Safari. Android usa o APK; computador segue na web.
const SEEN_KEY = "escutify_install_prompt_seen";

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone/iPad no navegador (ainda não aberto pelo ícone da Tela de Início). */
export function canInstallPwa(): boolean {
  return isAppleMobile && !isStandalone();
}

function browserName(): string | null {
  const ua = navigator.userAgent;
  if (/CriOS/.test(ua)) return "Chrome";
  if (/EdgiOS/.test(ua)) return "Edge";
  if (/FxiOS/.test(ua)) return "Firefox";
  return null;
}

export function InstallSheet({ onClose }: { onClose: () => void }) {
  const other = browserName();
  return (
    <div className="sheet-back" onClick={onClose} role="presentation">
      <div className="sheet install-sheet" onClick={(e) => e.stopPropagation()} role="dialog">
        <div className="sheet-grab" />
        <div className="install-head">
          <img src="/apple-touch-icon.png" alt="" className="install-icon" />
          <div>
            <h2>Instale o Escutify</h2>
            <p className="caption">
              Abrindo pelo ícone, a música continua com a tela bloqueada e aparece na Central de Controle.
            </p>
          </div>
        </div>
        <ol className="install-steps">
          <li>
            <span className="install-badge">{other ? <Share size={18} /> : <Ellipsis size={18} />}</span>
            <span>
              {other ? (
                <>Toque em <b>Compartilhar</b> na barra de endereço do {other}</>
              ) : (
                <>Toque em <b>•••</b> na barra do Safari e depois em <b>Compartilhar</b> <Share size={14} /></>
              )}
            </span>
          </li>
          <li>
            <span className="install-badge"><SquarePlus size={18} /></span>
            <span>
              Role a lista e escolha <b>Adicionar à Tela de Início</b>
            </span>
          </li>
          <li>
            <span className="install-badge"><Smartphone size={18} /></span>
            <span>
              Deixe <b>Abrir como App Web</b> ligado, toque em <b>Adicionar</b> e abra pelo ícone novo
            </span>
          </li>
        </ol>
        <button type="button" className="btn-primary" onClick={onClose}>
          Entendi
        </button>
      </div>
    </div>
  );
}

/** Abre sozinho no iPhone a cada visita pelo navegador (uma vez por sessão), até instalar. */
export function InstallPrompt() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!canInstallPwa()) return;
    try {
      if (sessionStorage.getItem(SEEN_KEY)) return;
      sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* sem sessionStorage (modo privado antigo): mostra mesmo assim */
    }
    const timer = setTimeout(() => setOpen(true), 800);
    return () => clearTimeout(timer);
  }, []);

  return open ? <InstallSheet onClose={() => setOpen(false)} /> : null;
}
