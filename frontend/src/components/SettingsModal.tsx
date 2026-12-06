import React, { useEffect, useId, useRef, useState } from "react";
import { RefreshCw, Upload, X } from "lucide-react";
import {
  IS_STATIC_DEMO,
  fetchMonarchStatus,
  loginMonarch,
  triggerMonarchSync,
  uploadCsvHistory,
} from "../api/client";
import type { MonarchStatusResponse } from "../types/substrate";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onDataUpdated: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  onDataUpdated,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const [status, setStatus] = useState<MonarchStatusResponse | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaSecret, setMfaSecret] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [csvMessage, setCsvMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      fetchMonarchStatus()
        .then(setStatus)
        .catch(() => {});
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback click-outside light-dismiss when browser lacks `closedby="any"`
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) dialog.close();
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await loginMonarch({
        email,
        password,
        mfa_secret_key: mfaSecret.trim() || undefined,
        mfa_code: mfaCode.trim() || undefined,
      });
      setPassword("");
      setMfaCode("");
      setMessage({ type: "ok", text: "Connected to Monarch Money and saved device session." });
      const st = await fetchMonarchStatus();
      setStatus(st);
    } catch (err) {
      setMessage({ type: "err", text: err instanceof Error ? err.message : "Login failed" });
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await triggerMonarchSync();
      setMessage({
        type: res.status === "success" ? "ok" : "err",
        text: res.message,
      });
      const st = await fetchMonarchStatus();
      setStatus(st);
      if (res.status === "success") {
        onDataUpdated();
      }
    } catch (err) {
      setMessage({ type: "err", text: err instanceof Error ? err.message : "Sync failed" });
    } finally {
      setBusy(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setCsvMessage(null);
    try {
      const res = await uploadCsvHistory(file);
      setCsvMessage({
        type: "ok",
        text: `Imported ${res.imported_rows} rows across ${res.tickers.length} tickers (${res.tickers.join(", ")}).`,
      });
      onDataUpdated();
    } catch (err) {
      setCsvMessage({
        type: "err",
        text: err instanceof Error ? err.message : "CSV upload failed",
      });
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        onClose();
      }}
    >
      <div className="dialog-header">
        <div>
          <h1 id={titleId}>Data Sources & Sync</h1>
          <p className="muted-xs">
            Strictly self-hosted. Share counts only — no fiat valuations or cloud telemetry.
          </p>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close settings dialog"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={18} />
        </button>
      </div>

      <div className="dialog-body">
        {IS_STATIC_DEMO && (
          <div className="feedback feedback--ok">
            You&apos;re viewing the hosted static demo on GitHub Pages. To connect Monarch Money or
            import your own CSV history locally,{" "}
            <a
              href="https://github.com/mosswild/fungible#quick-start-docker-compose"
              target="_blank"
              rel="noreferrer"
              style={{ color: "inherit", textDecoration: "underline" }}
            >
              self-host Fungible with Docker Compose
            </a>
            .
          </div>
        )}

        <section className="settings-card">
          <div className="settings-card-head">
            <h2>Monarch Money Sync</h2>
            <span
              className={`status-pill ${status?.session_exists ? "status-pill--ok" : "status-pill--idle"}`}
            >
              {status?.session_exists ? "Session Saved" : "Not Connected"}
            </span>
          </div>

          {status && (
            <div className="status-meta">
              <div>
                <strong>Daily Cron:</strong> <code>{status.sync_cron_schedule}</code>
              </div>
              {status.last_sync_at && (
                <div>
                  <strong>Last Sync:</strong> {status.last_sync_status} — {status.last_sync_message}
                </div>
              )}
            </div>
          )}

          <form className="settings-form" onSubmit={handleLogin}>
            <div className="form-grid">
              <label className="form-field">
                <span>Monarch Email</span>
                <input
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </label>
              <label className="form-field">
                <span>Password</span>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                />
              </label>
              <label className="form-field">
                <span>MFA TOTP Secret (optional)</span>
                <input
                  type="text"
                  value={mfaSecret}
                  onChange={(e) => setMfaSecret(e.target.value)}
                  placeholder="Base32 secret for silent MFA"
                />
              </label>
              <label className="form-field">
                <span>One-Time MFA Code (optional)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="6-digit code"
                />
              </label>
            </div>

            <div className="form-actions">
              <button type="submit" className="btn-primary" disabled={busy}>
                Connect & Save Session
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busy || !status?.session_exists}
                onClick={handleSync}
              >
                <RefreshCw size={14} className={busy ? "spin" : ""} />
                <span>Sync Now</span>
              </button>
            </div>
          </form>

          {message && (
            <p className={`inline-feedback inline-feedback--${message.type}`}>{message.text}</p>
          )}
        </section>

        <section className="settings-card">
          <h2>Backfill History via CSV</h2>
          <p className="muted-xs">
            Import historical share balances into your live SQLite database. Required columns:{" "}
            <code>date,ticker,shares</code> (optional:{" "}
            <code>account_id,account_name,display_name</code>).
          </p>

          <label className="upload-drop">
            <Upload size={16} />
            <span>Choose CSV file to import...</span>
            <input type="file" accept=".csv,text/csv" onChange={handleCsvUpload} disabled={busy} />
          </label>

          {csvMessage && (
            <p className={`inline-feedback inline-feedback--${csvMessage.type}`}>
              {csvMessage.text}
            </p>
          )}
        </section>
      </div>
    </dialog>
  );
};
