"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "./client";
import { RecoveryCodes } from "./LoginForm";
import { CopyButton } from "./client";

/* "… 7:37 p.m." already ends the sentence */
const sentence = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);

const ROLE_WORD = { admin: "Admin", manager: "Manager", staff: "Staff" };

async function post(body) {
  const res = await fetch("/api/auth/account", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

/* Your account: two-step sign-in, password, where you're signed in, and recent sign-ins. */
/* a private link the studio's calendar can be read from, in Google, Apple or Outlook */
function CalendarCard({ calendar, onChange }) {
  const [busy, setBusy] = useState(false);
  if (!calendar) return null;
  const url = calendar.token ? `${calendar.base}/api/calendar/${calendar.token}.ics` : "";
  const webcal = url.replace(/^https?:/, "webcal:");
  async function act(action, ok) {
    if (action === "calendar_new" && calendar.token && !window.confirm("Make a new link? Calendars using the old one stop updating.")) return;
    setBusy(true);
    const r = await post({ action });
    setBusy(false);
    if (r.ok) { toast(ok); onChange(); } else toast(r.data.error || "That didn't work.", "err");
  }
  return (
    <section className="card admin-card">
      <div className="card-title">The studio's calendar in yours</div>
      <p className="muted settings-lede">
        Deliveries, pickups and rentals going out and coming back, in Google Calendar, Apple Calendar or Outlook. It updates
        by itself, usually within a few hours. The link is yours: anyone who has it sees client names and addresses, so keep it private.
      </p>
      {url ? (
        <>
          <div className="cal-link">
            <code className="webhook-url" title={url}>{url}</code>
            <div className="cal-actions">
              <CopyButton text={url} small label="Copy link" toastText="Calendar link copied" />
              <a className="btn btn-ghost btn-sm" href={webcal}>Add to Apple Calendar</a>
              <a className="btn btn-ghost btn-sm" href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`} target="_blank" rel="noreferrer">Add to Google Calendar</a>
            </div>
          </div>
          <ul className="cal-help">
            <li>Google Calendar on a computer: Other calendars, +, From URL, then paste the link.</li>
            <li>iPhone: Settings, Calendar, Accounts, Add Account, Other, Add Subscribed Calendar, then paste it.</li>
          </ul>
          <div className="form-foot">
            <button type="button" className="link-btn danger" disabled={busy} onClick={() => act("calendar_off", "Calendar link turned off")}>Turn the link off</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act("calendar_new", "New calendar link made")}>Make a new link</button>
          </div>
        </>
      ) : (
        <div className="form-foot">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act("calendar_new", "Calendar link made")}>Make my calendar link</button>
        </div>
      )}
    </section>
  );
}

export default function AccountClient({ user, twoStep, passwordChanged, sessions, attempts, calendar = null }) {
  const router = useRouter();
  const others = sessions.filter((s) => !s.current);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Your account</div>
          <div className="page-sub">{user.name}, {user.email}, {ROLE_WORD[user.role] || user.role}</div>
        </div>
      </div>

      <div className="account-grid">
        <TwoStepCard twoStep={twoStep} onChange={() => router.refresh()} />
        <PasswordCard changed={passwordChanged} twoStepOn={twoStep.on} onChange={() => router.refresh()} />
      </div>

      <CalendarCard calendar={calendar} onChange={() => router.refresh()} />

      <section className="card admin-card">
        <div className="card-title">
          Where you're signed in
          <span className="spacer" />
          {others.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={async () => {
              const r = await post({ action: "signout_others" });
              if (r.ok) { toast(`Signed out of ${r.data.count} other device${r.data.count === 1 ? "" : "s"}`); router.refresh(); }
              else toast(r.data.error || "That didn't work.", "err");
            }}>Sign out everywhere else</button>
          )}
        </div>
        <ul className="device-list">
          {sessions.map((s) => (
            <li key={s.id} className="device-row">
              <div className="device-main">
                <div className="device-name">
                  {s.device}
                  {s.current && <span className="device-here">This device</span>}
                </div>
                <div className="sub">
                  {sentence(`Signed in ${s.started}${s.remember ? ", kept signed in for 30 days" : ""}`)} Last active {s.seen}{s.ip ? ` from ${s.ip}` : ""}.
                </div>
              </div>
              {!s.current && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={async () => {
                  const r = await post({ action: "signout_session", id: s.id });
                  if (r.ok) { toast("That device is signed out"); router.refresh(); }
                  else toast(r.data.error || "That didn't work.", "err");
                }}>Sign out</button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card admin-card">
        <div className="card-title">Recent sign-ins to your account</div>
        {attempts.length === 0 ? <div className="empty">No sign-ins recorded yet.</div> : (
          <div className="table-wrap">
            <table className="dtable compact">
              <thead><tr><th>When</th><th>What happened</th><th>Device</th><th>Network</th></tr></thead>
              <tbody>
                {attempts.map((a) => (
                  <tr key={a.id}>
                    <td><span title={a.full}>{a.when}</span></td>
                    <td><span className={"status " + (a.ok ? "st-active" : "st-fail")}><i />{a.what}</span></td>
                    <td>{a.device || <span className="muted">Unknown</span>}</td>
                    <td className="mono-ish">{a.ip || <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="admin-foot">
          See something you don't recognise? Change your password, then use Sign out everywhere else.
        </p>
      </section>
    </>
  );
}

function TwoStepCard({ twoStep, onChange }) {
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState(null);
  const [ended, setEnded] = useState(0);
  const [mode, setMode] = useState(""); // "" | "recovery" | "off" | "move"
  const [useRecovery, setUseRecovery] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(body, after) {
    setBusy(true);
    setError("");
    const r = await post(body);
    setBusy(false);
    if (!r.ok) { setError(r.data.error || "That didn't work."); return; }
    after(r.data);
  }

  function reset() {
    setSetup(null); setCode(""); setMode(""); setPassword(""); setError(""); setUseRecovery(false);
  }

  if (codes) {
    return (
      <section className="card admin-card">
        <div className="card-title">Save your recovery codes</div>
        <p className="muted account-note">
          Each code signs you in once if your phone is lost. Keep them in a password manager or on paper. They won't be shown again.
          {ended > 0 && ` Your other ${ended === 1 ? "device was" : `${ended} devices were`} signed out and will ask for a code next time.`}
        </p>
        <RecoveryCodes codes={codes} />
        <div className="form-foot">
          <button className="btn" onClick={() => { setCodes(null); setEnded(0); reset(); onChange(); }}>I've saved them</button>
        </div>
      </section>
    );
  }

  return (
    <section className="card admin-card">
      <div className="card-title">
        Two-step sign-in
        <span className="spacer" />
        <span className={"status " + (twoStep.on ? "st-active" : twoStep.required ? "st-fail" : "st-off")}>
          <i />{twoStep.on ? "On" : "Off"}
        </span>
      </div>
      {setup ? (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          run({ action: "2fa_confirm", setup: setup.setup, code }, (d) => { setCodes(d.recoveryCodes); setEnded(d.signedOut || 0); });
        }}>
          {setup.move && (
            <p className="account-note">Your old phone's codes stop working as soon as this one is set up, and so do your old recovery codes.</p>
          )}
          <ol className="setup-steps">
            <li>Open an authenticator app{setup.move ? " on the new phone" : ""}: Google Authenticator, Microsoft Authenticator, 1Password, or Passwords on iPhone.</li>
            <li>
              Scan this code.
              <div className="setup-qr"><img src={setup.qr} alt="QR code for your authenticator app" width="168" height="168" /></div>
              {setup.uri && <a className="setup-open btn btn-ghost btn-sm" href={setup.uri}>Add to an authenticator app on this phone</a>}
              <details className="setup-key"><summary>Can't scan it? Type this key instead</summary><code>{setup.key}</code></details>
            </li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
          <input className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric" autoComplete="one-time-code" placeholder="123456" aria-label="6-digit code" required autoFocus />
          {error && <div className="error-text" role="alert">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={reset}>Cancel</button>
            <button className="btn" disabled={busy || code.length !== 6}>{setup.move ? "Use this phone" : "Turn on"}</button>
          </div>
        </form>
      ) : twoStep.on ? (
        <>
          <p className="account-note">
            Signing in asks for a code from your authenticator app as well as your password. {sentence(`On since ${twoStep.since}`)}
            {" "}{twoStep.codesLeft} recovery code{twoStep.codesLeft === 1 ? "" : "s"} left.
            {twoStep.required && " The studio requires it for your role."}
          </p>
          {mode === "" && (
            <div className="account-actions">
              <button className="btn btn-ghost btn-sm" onClick={() => setMode("move")}>Move to a new phone</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setMode("recovery")}>Make new recovery codes</button>
              {!twoStep.required && <button className="btn btn-ghost btn-sm" onClick={() => setMode("off")}>Turn off</button>}
            </div>
          )}
          {mode && (
            <form className="stack" onSubmit={(e) => {
              e.preventDefault();
              if (mode === "recovery") run({ action: "2fa_recovery", password }, (d) => setCodes(d.recoveryCodes));
              else if (mode === "move") {
                run({ action: "2fa_move", password, ...(useRecovery ? { recovery: code } : { code }) }, (d) => {
                  setCode(""); setPassword(""); setUseRecovery(false); setSetup({ ...d, move: true });
                });
              } else run({ action: "2fa_disable", password, code }, () => { toast("Two-step sign-in is off"); reset(); onChange(); });
            }}>
              {mode === "move" && (
                <p className="account-note">
                  To prove it's you, enter your password and a code from your current phone. Lost the phone? Use one of your recovery codes instead.
                </p>
              )}
              <label className="field">
                <span>Your password</span>
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required autoFocus />
              </label>
              {(mode === "off" || (mode === "move" && !useRecovery)) && (
                <label className="field">
                  <span>Code from your app</span>
                  <input className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric" autoComplete="one-time-code" required />
                </label>
              )}
              {mode === "move" && useRecovery && (
                <label className="field">
                  <span>Recovery code</span>
                  <input value={code} onChange={(e) => setCode(e.target.value.slice(0, 20))} autoComplete="off" autoCapitalize="none"
                    spellCheck={false} placeholder="k7wd-3mfa" required />
                </label>
              )}
              {mode === "move" && (
                <button type="button" className="link-btn" onClick={() => { setUseRecovery(!useRecovery); setCode(""); setError(""); }}>
                  {useRecovery ? "Use a code from my phone" : "Use a recovery code"}
                </button>
              )}
              {error && <div className="error-text" role="alert">{error}</div>}
              <div className="modal-actions">
                <button type="button" className="btn btn-ghost" onClick={reset}>Cancel</button>
                <button className={"btn" + (mode === "off" ? " btn-bad" : "")} disabled={busy}>
                  {mode === "off" ? "Turn off two-step sign-in" : mode === "move" ? "Continue" : "Make new codes"}
                </button>
              </div>
            </form>
          )}
        </>
      ) : (
        <>
          <p className="account-note">
            {twoStep.required
              ? "The studio requires a code from your phone as well as your password. Set it up now, or you'll be asked at your next sign-in."
              : "Add a code from your phone to every sign-in, so a stolen or guessed password isn't enough on its own."}
          </p>
          {error && <div className="error-text" role="alert">{error}</div>}
          <div className="account-actions">
            <button className="btn btn-sm" disabled={busy} onClick={() => run({ action: "2fa_start" }, (d) => setSetup(d))}>
              Set up two-step sign-in
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function PasswordCard({ changed, twoStepOn, onChange }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const min = twoStepOn ? 8 : 15;

  return (
    <section className="card admin-card">
      <div className="card-title">Password</div>
      <p className="account-note">
        {changed ? `Last changed ${changed}. ` : ""}Changing it signs you out everywhere except this device.
      </p>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        const r = await post({ action: "password", current, next });
        setBusy(false);
        if (r.ok) { toast("Password changed. Your other devices are signed out."); setCurrent(""); setNext(""); onChange(); }
        else setError(r.data.error || "That didn't save.");
      }}>
        <label className="field">
          <span>Current password</span>
          <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
        <label className="field">
          <span>New password</span>
          <div className="input-with-action">
            <input type={show ? "text" : "password"} value={next} onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password" minLength={min} maxLength={128} required />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button>
          </div>
          <span className="field-hint">
            At least {min} characters{twoStepOn ? "" : " (8 once two-step sign-in is on)"}. A short phrase works well. Passwords found in data breaches are refused.
          </span>
        </label>
        {error && <div className="error-text" role="alert">{error}</div>}
        <div className="modal-actions">
          <button className="btn" disabled={busy}>{busy ? "Saving…" : "Change password"}</button>
        </div>
      </form>
    </section>
  );
}
