import { KeyRound } from "lucide-react";
import { useState } from "react";

import { api, ApiError, extractToken } from "../api/client";
import { useSettings } from "../state/settings";

export function SetupScreen() {
  const { connect } = useSettings();
  const [token, setToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = extractToken(token);

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      const info = await api.check(clean);
      await connect(clean, info.user, info.role);
    } catch (err) {
      const e = err as ApiError;
      setError(e.code === "unauthorized" ? "Token inválido." : e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="stage">
      <div className="phone">
        <div className="setup">
          <div className="glow" />
          <div className="setup-brand">
            <div className="logo-glow" />
            <img src="/logo.png" alt="" />
            <h1 className="display">Escutify</h1>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (clean.length >= 16 && !loading) void submit();
            }}
          >
            <div className={`field${error ? " error" : ""}`}>
              <KeyRound size={18} color="var(--text-muted)" />
              <input
                type="password"
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  setError(null);
                }}
                placeholder="Cole seu token de acesso"
                autoComplete="off"
              />
            </div>
            {error ? <p className="caption" style={{ color: "var(--danger)", margin: 0 }}>{error}</p> : null}
            <button type="submit" className="btn-primary" disabled={clean.length < 16 || loading}>
              {loading ? "Entrando…" : "Entrar"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
