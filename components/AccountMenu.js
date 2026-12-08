"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Modal, toast } from "./client";

const ROLE_WORD = { admin: "Admin", manager: "Manager", staff: "Staff" };

/* Your own account: change your password, sign out other devices. Opened from your name in the sidebar. */
export default function AccountMenu({ user, onSignOut }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("menu");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function close() {
    setOpen(false);
    setMode("menu");
    setCurrent("");
    setNext("");
    setError("");
  }

  async function call(body) {
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/account", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setError(d.error || "That didn't work. Try again.");
    return res.ok;
  }

  return (
    <>
      <button type="button" className="side-user-btn" onClick={() => setOpen(true)} aria-label="Your account">
        <span className="side-avatar" aria-hidden="true">{(user.name || "?").slice(0, 1).toUpperCase()}</span>
        <span className="side-user-meta">
          <span className="side-user-name">{user.name}</span>
          <span className="side-user-role">{ROLE_WORD[user.role] || user.role}</span>
        </span>
      </button>

      {open && createPortal(
        <Modal title={mode === "password" ? "Change my password" : "Your account"} onClose={close} className="modal-over-drawer">
          {mode === "menu" ? (
            <div className="stack">
              <dl className="kv">
                <dt>Name</dt><dd>{user.name}</dd>
                <dt>Email</dt><dd>{user.email}</dd>
                <dt>Role</dt><dd>{ROLE_WORD[user.role] || user.role}</dd>
              </dl>
              {error && <div className="error-text" role="alert">{error}</div>}
              <div className="account-actions">
                <button className="btn btn-ghost" onClick={() => setMode("password")}>Change my password</button>
                <button className="btn btn-ghost" disabled={busy} onClick={async () => {
                  if (await call({ action: "signout_others" })) { toast("Your other devices are signed out"); close(); }
                }}>Sign out my other devices</button>
                <button className="btn btn-ghost" onClick={() => { close(); onSignOut(); }}>Sign out</button>
              </div>
            </div>
          ) : (
            <form className="stack" onSubmit={async (e) => {
              e.preventDefault();
              if (await call({ action: "password", current, next })) {
                toast("Password changed. Your other devices are signed out.");
                close();
              }
            }}>
              <label className="field">
                <span>Current password</span>
                <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)}
                  autoComplete="current-password" required autoFocus />
              </label>
              <label className="field">
                <span>New password, at least 8 characters</span>
                <input type="password" value={next} minLength={8} onChange={(e) => setNext(e.target.value)}
                  autoComplete="new-password" required />
                <span className="field-hint">This device stays signed in. Every other one is signed out.</span>
              </label>
              {error && <div className="error-text" role="alert">{error}</div>}
              <div className="modal-actions">
                <button type="button" className="btn btn-ghost" onClick={() => { setMode("menu"); setError(""); }}>Back</button>
                <button className="btn" type="submit" disabled={busy}>{busy ? "Saving…" : "Change password"}</button>
              </div>
            </form>
          )}
        </Modal>,
        document.body,
      )}
    </>
  );
}
