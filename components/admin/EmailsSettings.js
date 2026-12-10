"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { KINDS, GROUPS, VAR_HELP, DEFAULT_TEMPLATES, renderEmail, sampleVars } from "@/lib/email/templates.js";

const STATUS = {
  sent: ["Sent", "st-active"],
  queued: ["Waiting", "st-warn"],
  sending: ["Sending", "st-warn"],
  failed: ["Didn't go out", "st-fail"],
  skipped: ["Not sent", "st-off"],
};

function when(ts) {
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/* One email's wording: subject, body, the placeholders it can use, and how it looks. */
function WordingEditor({ kind, settings, business, base, busy, onSave, onReset, onTest, onClose }) {
  const current = settings.templates[kind] || DEFAULT_TEMPLATES[kind];
  const [subject, setSubject] = useState(current.subject);
  const [body, setBody] = useState(current.body);
  const changed = subject !== current.subject || body !== current.body;
  const custom = !!settings.templates[kind];
  const preview = useMemo(() => {
    const t = { ...settings, templates: { ...settings.templates, [kind]: { subject, body } } };
    return renderEmail({
      kind, settings: t, vars: sampleVars(kind, base, settings), business,
      unsubscribeUrl: kind === "review" ? `${base}/u/sample` : "",
    });
  }, [kind, subject, body, settings, business, base]);

  return (
    <div className="email-editor">
      <label className="field">
        <span>Subject</span>
        <input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
      </label>
      <label className="field">
        <span>Message</span>
        <textarea rows={9} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
        <span className="field-hint">
          A blank line starts a new paragraph. A link on its own line shows as a button. Your name, phone and address are added at the bottom.
        </span>
      </label>
      <div className="email-vars" aria-label="Words the app fills in">
        {KINDS[kind].vars.map((v) => (
          <span key={v} className="email-var"><code>{`{${v}}`}</code> {VAR_HELP[v]}</span>
        ))}
      </div>
      <div className="email-preview">
        <div className="email-preview-subject"><span className="muted">Subject</span> {preview.subject}</div>
        <iframe title={`Preview of “${KINDS[kind].label}”`} srcDoc={preview.html} sandbox="allow-same-origin"
          onLoad={(e) => {
            // no scripts run in the preview; the page only reads its height so the whole email shows
            try { e.currentTarget.style.height = `${e.currentTarget.contentDocument.documentElement.scrollHeight}px`; } catch { /* keep the default height */ }
          }} />
        <p className="field-hint">Shown with a made-up client, Amira, so you can see the filled-in words.</p>
      </div>
      <div className="form-foot">
        <span className={"form-state" + (changed ? " dirty" : "")}>
          {changed ? "Unsaved changes" : custom ? "Your wording" : "Our wording"}
        </span>
        {custom && !changed && <button type="button" className="link-btn" disabled={busy} onClick={onReset}>Use ours instead</button>}
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy || changed} onClick={onTest}
          title={changed ? "Save first, then send yourself a test" : undefined}>Send me a test</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
        <button type="button" className="btn btn-sm" disabled={busy || !changed} onClick={() => onSave(subject, body)}>Save wording</button>
      </div>
    </div>
  );
}

/* Settings → Emails: what the app sends clients, from which address, in whose words. */
export default function EmailsSettings({ settings: initial, ready, business, base, recent, sentToday, me }) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState("");
  const [form, setForm] = useState({
    fromName: initial.fromName, fromAddress: initial.fromAddress, replyTo: initial.replyTo, reviewUrl: initial.reviewUrl,
    dailyLimit: String(initial.dailyLimit), before: String(initial.reminders.before), onDay: initial.reminders.onDay, after: String(initial.reminders.after),
  });
  const saved = {
    fromName: s.fromName, fromAddress: s.fromAddress, replyTo: s.replyTo, reviewUrl: s.reviewUrl,
    dailyLimit: String(s.dailyLimit), before: String(s.reminders.before), onDay: s.reminders.onDay, after: String(s.reminders.after),
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  async function post(body) {
    setBusy(true);
    const res = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const d = res ? await res.json().catch(() => ({})) : { error: "No connection. Check your internet and try again." };
    setBusy(false);
    return { ok: !!res?.ok, d };
  }

  async function save(patch, ok) {
    const { ok: good, d } = await post({ emails: patch });
    if (d.emails) setS(d.emails);
    if (good) { toast(ok); router.refresh(); return true; }
    toast(d.error || "Couldn't save. Try again.", "err");
    return false;
  }

  async function saveSending(e) {
    e.preventDefault();
    const good = await save({
      fromName: form.fromName, fromAddress: form.fromAddress, replyTo: form.replyTo, reviewUrl: form.reviewUrl,
      dailyLimit: form.dailyLimit, reminders: { before: form.before, onDay: form.onDay, after: form.after },
    }, "Saved");
    if (good) setForm((f) => ({ ...f }));
  }

  async function test(kind) {
    const { ok, d } = await post({ emailTest: kind });
    if (ok) toast(`Test sent to ${d.to}`);
    else toast(d.error || "The test didn't go out.", "err");
    router.refresh();
  }

  async function retry(id) {
    const { ok, d } = await post({ emailRetry: id });
    if (ok) toast("Sent");
    else toast(d.error || "It didn't go out.", "err");
    router.refresh();
  }

  const toggleKind = (kind) => {
    const off = s.off.includes(kind) ? s.off.filter((k) => k !== kind) : [...s.off, kind];
    save({ off }, s.off.includes(kind) ? `“${KINDS[kind].label}” will go out` : `“${KINDS[kind].label}” won't go out`);
  };

  const setupLeft = !ready.key || !s.fromAddress;

  return (
    <>
      <section className="card admin-card">
        <div className="card-title">Emails to clients</div>
        <div className="toggle-row">
          <div>
            <div className="toggle-name">Send clients emails at the moments below</div>
            <div className="muted toggle-desc">
              From your own address, in your words. Each email goes once, and a client's reply comes to you. Nothing is sent to
              a client until this is on.
            </div>
            {setupLeft && <div className="admin-foot warn-line">Finish Sending, on the right, first. Then send yourself a test.</div>}
          </div>
          <button type="button" role="switch" aria-checked={s.enabled} aria-label="Send clients emails"
            className={"switch" + (s.enabled ? " on" : "")} disabled={busy || (setupLeft && !s.enabled)}
            onClick={() => save({ enabled: !s.enabled }, s.enabled ? "Client emails are off" : "Client emails are on")} />
        </div>
      </section>

      <div className="settings-split">
        <section className="card admin-card">
          <div className="card-title">What goes out, and when</div>
          {GROUPS.map(([g, label]) => (
            <div className="email-group" key={g}>
              <h3 className="email-group-title">{label}</h3>
              {Object.entries(KINDS).filter(([, k]) => k.group === g).map(([kind, k]) => {
                const on = !s.off.includes(kind);
                const needsReview = kind === "review" && !s.reviewUrl;
                const needsAddress = kind === "review" && !business.address;
                return (
                  <div className="email-kind" key={kind}>
                    <div className="email-kind-row">
                      <div>
                        <div className="toggle-name">{k.label}{s.templates[kind] ? <span className="email-own">your wording</span> : null}</div>
                        <div className="muted toggle-desc">{k.when}</div>
                        {needsReview && on && <div className="admin-foot warn-line">Add your Google review link under Sending, or these are skipped.</div>}
                        {needsAddress && on && <div className="admin-foot warn-line">Add your mailing address in Settings → Business. Canada's anti-spam law asks for one in emails like this.</div>}
                      </div>
                      <div className="email-kind-actions">
                        <button type="button" className="link-btn" aria-expanded={open === kind} onClick={() => setOpen(open === kind ? "" : kind)}>
                          {open === kind ? "Close" : "Wording"}
                        </button>
                        <button type="button" role="switch" aria-checked={on} aria-label={`Send “${k.label}”`}
                          className={"switch" + (on ? " on" : "")} disabled={busy} onClick={() => toggleKind(kind)} />
                      </div>
                    </div>
                    {open === kind && (
                      <WordingEditor
                        key={kind + JSON.stringify(s.templates[kind] || null)}
                        kind={kind} settings={s} business={business} base={base} busy={busy}
                        onSave={(subject, body) => save({ template: { kind, subject, body } }, "Wording saved")}
                        onReset={() => save({ template: { kind, reset: true } }, "Back to our wording")}
                        onTest={() => test(kind)}
                        onClose={() => setOpen("")}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </section>

        <aside className="card admin-card">
          <div className="card-title">Sending</div>
          <dl className="kv">
            <dt>Resend key</dt>
            <dd>{ready.key ? <span className="status st-active"><i />Set</span> : <span className="status st-fail"><i />RESEND_API_KEY missing</span>}</dd>
            <dt>Today</dt>
            <dd>{sentToday} of {s.dailyLimit} sent</dd>
          </dl>
          <form onSubmit={saveSending} className="email-sending">
            <label className="field">
              <span>From name</span>
              <input value={form.fromName} maxLength={80} onChange={set("fromName")} placeholder={business.name || "Your business name"} />
            </label>
            <label className="field">
              <span>From address</span>
              <input type="email" value={form.fromAddress} maxLength={200} onChange={set("fromAddress")} placeholder="hello@yourdomain.com" />
              <span className="field-hint">On the domain you verified in Resend.</span>
            </label>
            <label className="field">
              <span>Replies go to</span>
              <input type="email" value={form.replyTo} maxLength={200} onChange={set("replyTo")} placeholder={business.email || "you@yourdomain.com"} />
              <span className="field-hint">Leave empty to use the email in Settings → Business.</span>
            </label>
            <label className="field">
              <span>Google review link</span>
              <input value={form.reviewUrl} maxLength={500} onChange={set("reviewUrl")} placeholder="https://g.page/r/…/review" />
              <span className="field-hint">From your Google Business Profile: Ask for reviews, then copy the link.</span>
            </label>
            <fieldset className="email-reminders">
              <legend>Balance reminders</legend>
              <label className="inline-field">
                <input type="number" inputMode="numeric" min={1} max={30} value={form.before} onChange={set("before")} aria-label="Days before the due date" />
                <span>days before</span>
              </label>
              <label className="check-row">
                <input type="checkbox" checked={form.onDay} onChange={set("onDay")} />
                <span>on the day</span>
              </label>
              <label className="inline-field">
                <input type="number" inputMode="numeric" min={0} max={30} value={form.after} onChange={set("after")} aria-label="Days after the due date" />
                <span>days after</span>
              </label>
              <span className="field-hint">The due date comes from Settings → Payments, or an invoice's own due date.</span>
            </fieldset>
            <label className="field">
              <span>Most emails a day</span>
              <input type="number" inputMode="numeric" min={10} max={5000} value={form.dailyLimit} onChange={set("dailyLimit")} />
              <span className="field-hint">Resend's free plan sends 100 a day. Anything over waits for tomorrow.</span>
            </label>
            <div className="form-foot">
              <span className={"form-state" + (dirty ? " dirty" : "")}>{dirty ? "Unsaved changes" : "Saved"}</span>
              <button className="btn" type="submit" disabled={busy || !dirty}>{busy ? "Saving…" : "Save"}</button>
            </div>
          </form>
          <ol className="setup-steps">
            <li>Make a free account at resend.com and add your domain. Resend shows three DNS records: add them where your domain is managed (for a Shopify domain, Shopify admin → Settings → Domains).</li>
            <li>In Resend, create an API key with sending access. Put it in Vercel as <code>RESEND_API_KEY</code> and redeploy.</li>
            <li>Fill in the address emails come from, save, and send yourself a test from any email's Wording. Tests go to {me || "your sign-in address"}.</li>
          </ol>
        </aside>
      </div>

      <section className="card admin-card">
        <div className="card-title">Recent emails</div>
        {recent.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Nothing sent yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="dtable email-log">
              <thead><tr><th>When</th><th>To</th><th>Email</th><th>About</th><th>Status</th><th /></tr></thead>
              <tbody>
                {recent.map((r) => {
                  const [word, cls] = STATUS[r.status] || STATUS.queued;
                  return (
                    <tr key={r.id}>
                      <td>{when(r.sent_at || r.send_after || r.created_at)}</td>
                      <td className="email-to">{r.to_email || <span className="muted">erased</span>}</td>
                      <td>{r.test ? "Test: " : ""}{KINDS[r.kind]?.label || r.kind}</td>
                      <td>
                        {r.doc_token ? <a className="link-green" href={`/i/${r.doc_token}`} target="_blank" rel="noreferrer">{r.doc_number}</a>
                          : r.order_id ? <a className="link-green" href={`/orders/${r.order_id}`}>Order #{r.order_id}</a> : <span className="muted">—</span>}
                      </td>
                      <td>
                        <span className={"status " + cls}><i />{word}</span>
                        {r.error && r.status !== "sent" && <div className="muted email-err">{r.error}</div>}
                      </td>
                      <td className="num">
                        {r.status === "failed" && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => retry(r.id)}>Try again</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
