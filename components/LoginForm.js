"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BRAND } from "@/lib/brand";

/* Sign-in: password, then (when needed) a two-step code, two-step setup, recovery codes, or a new password. */
export default function LoginForm({ photo = "", allowRemember = true }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [stage, setStage] = useState("password");
  const [flow, setFlow] = useState(null); // the server's description of the current step
  const [after, setAfter] = useState(null); // what comes after the recovery codes screen
  const [codes, setCodes] = useState([]);
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  function restart(message = "") {
    setStage("password");
    setFlow(null);
    setCode("");
    setNewPassword("");
    setUseRecovery(false);
    setError(message);
  }

  function goHome() {
    router.push("/");
    router.refresh();
  }

  /* move to whatever the server says comes next */
  function advance(data) {
    setCode("");
    setError("");
    if (data.recoveryCodes?.length) {
      setCodes(data.recoveryCodes);
      setAfter(data);
      setSaved(false);
      setStage("codes");
      return;
    }
    if (data.ok) return goHome();
    setFlow(data);
    setStage(data.step === "password" ? "newpassword" : data.step);
  }

  async function send(url, body) {
    setError("");
    setLoading(true);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.restart) restart(data.error);
        else setError(data.error || "That didn't work. Try again.");
        return;
      }
      advance(data);
    } catch {
      setError("Couldn't reach the studio app. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  const stepUrl = "/api/auth/login/step";

  return (
    <div className="login-wrap">
      <div className={"login-art" + (photo ? " has-photo" : "")} aria-hidden="true"
        style={photo ? { backgroundImage: `url(${photo})` } : undefined}>
        <div>
          <div className="wm-name">{BRAND.name}</div>
          <div className="wm-sub">{BRAND.sub}</div>
        </div>
        <p className="wm-line">{BRAND.line}</p>
      </div>
      <main className="login-side">
        <div className="login-card">
          {stage === "password" && (
            <>
              <div className="login-logo">
                <h1 className="name">Welcome back</h1>
                <p className="sub">Sign in to the {BRAND.name} {BRAND.product.toLowerCase()}.</p>
              </div>
              <form className="stack" onSubmit={(e) => { e.preventDefault(); send("/api/auth/login", { email, password, remember }); }}>
                <label className="field">
                  <span>Email</span>
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
                </label>
                <label className="field">
                  <span>Password</span>
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
                </label>
                {allowRemember && (
                  <label className="check-row login-remember">
                    <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                    <span>Keep me signed in on this device for 30 days</span>
                  </label>
                )}
                {error && <div className="error-text" role="alert">{error}</div>}
                <button className="btn btn-block login-go" type="submit" disabled={loading}>
                  {loading ? "Signing in…" : "Sign in"}
                </button>
              </form>
            </>
          )}

          {stage === "code" && (
            <>
              <div className="login-logo">
                <h1 className="name">Two-step sign-in</h1>
                <p className="sub">
                  {useRecovery
                    ? "Type one of the recovery codes you saved when you set this up. Each works once."
                    : "Enter the 6-digit code from your authenticator app."}
                </p>
              </div>
              <form className="stack" onSubmit={(e) => {
                e.preventDefault();
                send(stepUrl, useRecovery ? { ticket: flow.ticket, recovery: code } : { ticket: flow.ticket, code });
              }}>
                <label className="field">
                  <span>{useRecovery ? "Recovery code" : "Code"}</span>
                  {useRecovery
                    ? <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="abcd-efgh" autoComplete="off" autoFocus required />
                    : <input className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                        inputMode="numeric" autoComplete="one-time-code" placeholder="123456" autoFocus required />}
                </label>
                {error && <div className="error-text" role="alert">{error}</div>}
                <button className="btn btn-block login-go" type="submit" disabled={loading || (!useRecovery && code.length !== 6)}>
                  {loading ? "Checking…" : "Continue"}
                </button>
                <div className="login-links">
                  <button type="button" className="link-btn" onClick={() => { setUseRecovery(!useRecovery); setCode(""); setError(""); }}>
                    {useRecovery ? "Use the app code instead" : "Use a recovery code"}
                  </button>
                  <button type="button" className="link-btn" onClick={() => restart()}>Start over</button>
                </div>
              </form>
            </>
          )}

          {stage === "setup" && flow && (
            <>
              <div className="login-logo">
                <h1 className="name">Set up two-step sign-in</h1>
                <p className="sub">{flow.reason} Setting it up takes about a minute.</p>
              </div>
              <ol className="setup-steps">
                <li>Open an authenticator app on your phone: Google Authenticator, Microsoft Authenticator, 1Password, or Passwords on iPhone.</li>
                <li>
                  Add an account by scanning this code.
                  <div className="setup-qr"><img src={flow.qr} alt="QR code for your authenticator app" width="176" height="176" /></div>
                  {flow.uri && <a className="setup-open btn btn-ghost btn-sm" href={flow.uri}>Add to an authenticator app on this phone</a>}
                  <details className="setup-key">
                    <summary>Can't scan it? Type this key instead</summary>
                    <code>{flow.key}</code>
                  </details>
                </li>
                <li>Type the 6-digit code the app shows.</li>
              </ol>
              <form className="stack" onSubmit={(e) => { e.preventDefault(); send(stepUrl, { ticket: flow.ticket, code }); }}>
                <input className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                  inputMode="numeric" autoComplete="one-time-code" placeholder="123456" aria-label="6-digit code" required />
                {error && <div className="error-text" role="alert">{error}</div>}
                <button className="btn btn-block login-go" type="submit" disabled={loading || code.length !== 6}>
                  {loading ? "Checking…" : "Turn on two-step sign-in"}
                </button>
                <div className="login-links">
                  <button type="button" className="link-btn" onClick={() => restart()}>Start over</button>
                </div>
              </form>
            </>
          )}

          {stage === "codes" && (
            <>
              <div className="login-logo">
                <h1 className="name">Save your recovery codes</h1>
                <p className="sub">
                  If your phone is lost or replaced, each code lets you sign in once. Keep them in a password manager
                  or on paper somewhere safe. They won't be shown again.
                </p>
              </div>
              <RecoveryCodes codes={codes} />
              <label className="check-row login-remember">
                <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
                <span>I've saved these codes</span>
              </label>
              <button type="button" className="btn btn-block login-go" disabled={!saved} onClick={() => {
                const next = after;
                setAfter(null);
                setCodes([]);
                if (!next || next.ok) goHome();
                else advance({ ...next, recoveryCodes: null });
              }}>Continue</button>
            </>
          )}

          {stage === "newpassword" && flow && (
            <>
              <div className="login-logo">
                <h1 className="name">Choose your own password</h1>
                <p className="sub">
                  {flow.temporary
                    ? "The password you were given is temporary. Pick one only you know."
                    : "You're still on the password the app was set up with. Pick one only you know."}
                </p>
              </div>
              <form className="stack" onSubmit={(e) => { e.preventDefault(); send(stepUrl, { ticket: flow.ticket, password: newPassword }); }}>
                <label className="field">
                  <span>New password</span>
                  <div className="input-with-action">
                    <input type={showPw ? "text" : "password"} value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                      autoComplete="new-password" minLength={flow.minLength || 15} maxLength={128} autoFocus required />
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowPw(!showPw)}>{showPw ? "Hide" : "Show"}</button>
                  </div>
                  <span className="field-hint">
                    At least {flow.minLength || 15} characters. A short phrase is easiest to remember, like
                    “peonies for june weddings”. Passwords found in data breaches are refused.
                  </span>
                </label>
                {error && <div className="error-text" role="alert">{error}</div>}
                <button className="btn btn-block login-go" type="submit" disabled={loading}>
                  {loading ? "Saving…" : "Save and continue"}
                </button>
              </form>
            </>
          )}

          <p className="login-foot"><a href="/privacy" target="_blank" rel="noreferrer">Privacy</a></p>
        </div>
      </main>
    </div>
  );
}

export function RecoveryCodes({ codes }) {
  const text = codes.join("\n");
  return (
    <div className="recovery">
      <ul className="recovery-grid">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="recovery-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={async () => {
          try { await navigator.clipboard.writeText(text); } catch { /* clipboard blocked */ }
        }}>Copy</button>
        <a className="btn btn-ghost btn-sm" download="recovery-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(`${BRAND.name} ${BRAND.sub} recovery codes\nEach code works once.\n\n${text}\n`)}`}>
          Download
        </a>
      </div>
    </div>
  );
}
