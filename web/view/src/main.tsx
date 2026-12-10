import React from "react";
import ReactDOM from "react-dom/client";

import App from "./App";
import { isAppleMobile } from "./api/client";
import { watchForNewVersion } from "./lib/freshness";
import { startOffline } from "./state/offline";
import "./theme.css";
import "./app.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// deploy novo com a aba aberta: recarrega ao voltar para a aba (se nada estiver tocando)
if (import.meta.env.PROD) watchForNewVersion();

// PWA só no iPhone/iPad: no Android o app é o APK (/api/app/*), no computador a web segue igual
if (isAppleMobile) {
  const manifest = document.createElement("link");
  manifest.rel = "manifest";
  manifest.href = "/manifest.json";
  document.head.appendChild(manifest);

  // service worker (casca do app sem rede) e armazenamento que o sistema não apaga sozinho
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    });
  }
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  void startOffline();
  if (standalone && navigator.storage?.persist) {
    void navigator.storage.persisted().then((done) => (done ? undefined : navigator.storage.persist()));
  }
}
