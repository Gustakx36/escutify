import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { api, ApiError, configureApi, extractToken } from "../api/client";

const TOKEN_KEY = "escutify_token";
// quem é a pessoa do token: o app instalado abre sem internet (músicas baixadas no aparelho)
const IDENTITY_KEY = "escutify_identity";

function rememberIdentity(user: string, role: string) {
  try {
    localStorage.setItem(IDENTITY_KEY, JSON.stringify({ user, role }));
  } catch {
    /* sem localStorage */
  }
}

function savedIdentity(): { user: string; role: string } | null {
  try {
    const raw = localStorage.getItem(IDENTITY_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
const ACCENT_KEY = "escutify_accent";

export type AccentKey = "neon" | "lima" | "violeta" | "coral" | "ciano";

export interface Accent {
  key: AccentKey;
  name: string;
  color: string;
  deep: string;
  ink: string;
}

export const accents: Record<AccentKey, Accent> = {
  neon: { key: "neon", name: "Escutify", color: "#62F27A", deep: "#17652D", ink: "#03140A" },
  lima: { key: "lima", name: "Lima", color: "#C6FF3D", deep: "#56740F", ink: "#121A02" },
  violeta: { key: "violeta", name: "Violeta", color: "#A98BFF", deep: "#4A31A8", ink: "#120A2C" },
  coral: { key: "coral", name: "Coral", color: "#FF7A59", deep: "#93311A", ink: "#2A0B03" },
  ciano: { key: "ciano", name: "Ciano", color: "#3DD9F5", deep: "#0F6677", ink: "#03191E" },
};

interface SettingsCtx {
  ready: boolean;
  connected: boolean;
  user: string;
  role: string;
  isAdmin: boolean;
  accent: Accent;
  setAccent: (key: AccentKey) => void;
  connect: (token: string, user: string, role: string) => Promise<void>;
  disconnect: () => void;
  refreshIdentity: (user: string, role: string) => void;
}

const Ctx = createContext<SettingsCtx | null>(null);

function readAccent(): AccentKey {
  const saved = localStorage.getItem(ACCENT_KEY) as AccentKey | null;
  return saved && accents[saved] ? saved : "neon";
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [user, setUser] = useState("");
  const [role, setRole] = useState("user");
  const [accentKey, setAccentKey] = useState<AccentKey>(readAccent);

  useEffect(() => {
    const accent = accents[accentKey];
    const root = document.documentElement;
    root.style.setProperty("--accent", accent.color);
    root.style.setProperty("--accent-deep", accent.deep);
    root.style.setProperty("--accent-ink", accent.ink);
  }, [accentKey]);

  useEffect(() => {
    const saved = localStorage.getItem(TOKEN_KEY);
    if (!saved) {
      setReady(true);
      return;
    }
    configureApi(saved);
    api
      .system()
      .then((info) => {
        setUser(info.user);
        setRole(info.role);
        setConnected(true);
        rememberIdentity(info.user, info.role);
      })
      .catch((err) => {
        // sem rede: entra com a identidade salva (só o token recusado desloga)
        const known = savedIdentity();
        const refused = err instanceof ApiError && (err.status === 401 || err.status === 403);
        if (!refused && known) {
          setUser(known.user);
          setRole(known.role);
          setConnected(true);
          return;
        }
        configureApi("");
        localStorage.removeItem(TOKEN_KEY);
      })
      .finally(() => setReady(true));
  }, []);

  const connect = useCallback(async (raw: string, u: string, r: string) => {
    const clean = extractToken(raw);
    configureApi(clean);
    localStorage.setItem(TOKEN_KEY, clean);
    rememberIdentity(u, r);
    setUser(u);
    setRole(r);
    setConnected(true);
  }, []);

  const disconnect = useCallback(() => {
    configureApi("");
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(IDENTITY_KEY);
    // o que estava tocando é da pessoa que saiu
    localStorage.removeItem("escutify_player");
    setConnected(false);
    setUser("");
    setRole("user");
  }, []);

  const refreshIdentity = useCallback((nextUser: string, nextRole: string) => {
    setUser(nextUser);
    setRole(nextRole);
  }, []);

  const setAccent = useCallback((key: AccentKey) => {
    setAccentKey(key);
    localStorage.setItem(ACCENT_KEY, key);
  }, []);

  const value = useMemo(
    () => ({
      ready,
      connected,
      user,
      role,
      isAdmin: role === "admin",
      accent: accents[accentKey],
      setAccent,
      connect,
      disconnect,
      refreshIdentity,
    }),
    [ready, connected, user, role, accentKey, setAccent, connect, disconnect, refreshIdentity],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettings() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("SettingsProvider");
  return ctx;
}

export function useAccent() {
  return useSettings().accent;
}
