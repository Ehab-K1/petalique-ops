"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";

/* "Dec 8, 2026" from YYYY-MM-DD; incident records span years */
function day(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

const RISK = [
  ["unsure", "Still assessing"],
  ["yes", "Yes, a real risk of significant harm"],
  ["no", "No real risk of significant harm"],
];
const riskWord = (k) => (RISK.find(([x]) => x === k) || [])[1] || k;
const BLANK = {
  discovered_on: "", occurred: "", summary: "", information: "", people_affected: "",
  risk: "unsure", risk_reasoning: "", steps_taken: "", reported_on: "", notified_on: "",
};

/* Settings → Privacy: the public notice's details, the incident record, and how long things are kept. */
export default function PrivacySettings({ privacy, businessEmail, incidents, today }) {
  const router = useRouter();
  const [p, setP] = useState({ contactName: privacy.contactName, contactEmail: privacy.contactEmail, storage: privacy.storage });
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(null);
  const dirty = p.contactName !== privacy.contactName || p.contactEmail !== privacy.contactEmail || p.storage !== privacy.storage;

  async function savePrivacy(e) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch("/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ privacy: p }),
    });
    const d = await res.json().catch(() => ({}));
    setSaving(false);
    if (res.ok) { toast("Saved. The privacy notice shows the new details."); router.refresh(); }
    else toast(d.error || "Couldn't save. Try again.", "err");
  }

  return (
    <>
      <div className="settings-split">
        <form className="card admin-card" onSubmit={savePrivacy}>
          <div className="card-title">
            Privacy notice
            <span className="spacer" />
            <a className="link-green" href="/privacy" target="_blank" rel="noreferrer">Open the notice</a>
          </div>
          <p className="settings-lede">
            The public page linked from your order form and sign-in page. It says what you collect, why, where it's kept,
            and how customers can ask for a copy or for deletion. Canadian privacy law asks every business to name someone
            responsible for this.
          </p>
          <div className="form-grid-2">
            <label className="field">
              <span>Person responsible for privacy</span>
              <input value={p.contactName} onChange={(e) => setP({ ...p, contactName: e.target.value })} placeholder="Your name, or a role like “The owner”" />
            </label>
            <label className="field">
              <span>Email for privacy requests</span>
              <input type="email" value={p.contactEmail} onChange={(e) => setP({ ...p, contactEmail: e.target.value })}
                placeholder={businessEmail || "privacy@yourstudio.ca"} />
              <span className="field-hint">Left empty, the notice uses the studio email.</span>
            </label>
          </div>
          <label className="field">
            <span>Where the information is kept</span>
            <textarea rows={3} value={p.storage} onChange={(e) => setP({ ...p, storage: e.target.value })} />
            <span className="field-hint">
              The app's servers run in the United States (Vercel). Check your database's region in the Neon console and adjust
              this if it's elsewhere. Customers have to be told when their information is kept outside Canada.
            </span>
          </label>
          <div className="form-foot">
            <span className={"form-state" + (dirty ? " dirty" : "")}>{dirty ? "Unsaved changes" : "All changes saved"}</span>
            <button className="btn" type="submit" disabled={saving || !dirty}>{saving ? "Saving…" : "Save"}</button>
          </div>
        </form>

        <aside className="card admin-card privacy-aside">
          <div className="card-title">How long things are kept</div>
          <dl className="kv">
            <dt>Orders, invoices, payments</dt><dd>Six years after the tax year (Canada Revenue Agency). Erasing a customer removes their name from these, not the records.</dd>
            <dt>Customer details</dt><dd>Until you delete or erase them. Customer page → ⋯ → Erase personal details.</dd>
            <dt>Sign-in records</dt><dd>24 months, then deleted automatically.</dd>
            <dt>Ended sessions</dt><dd>90 days.</dd>
            <dt>Incident records</dt><dd>Kept; they can't be deleted.</dd>
          </dl>
          <p className="admin-foot">
            The notice is written from how this app works. Have a lawyer read it before you rely on it.
          </p>
        </aside>
      </div>

      <section className="card admin-card">
        <div className="card-title">
          Privacy incidents
          <small>{incidents.length ? `${incidents.length} on record` : "none on record"}</small>
          <span className="spacer" />
          <button type="button" className="btn btn-sm" onClick={() => setEditing({ ...BLANK, discovered_on: today })}>Record an incident</button>
        </div>
        <p className="settings-lede">
          If personal information is lost, stolen, or seen by someone who shouldn't have it (a lost phone with the app open,
          an invoice emailed to the wrong person), record it here. Canadian law asks you to keep a record of every one for at least
          24 months, and to report it to the{" "}
          <a className="link-green" href="https://www.priv.gc.ca/en/report-a-concern/report-a-privacy-breach-at-your-organization/report-a-privacy-breach-at-your-business/" target="_blank" rel="noreferrer">Privacy Commissioner</a>
          {" "}and tell the people affected when there's a real risk of significant harm.
        </p>
        {incidents.length === 0 ? (
          <div className="empty">Nothing recorded. That's the goal.</div>
        ) : (
          <div className="table-wrap">
            <table className="dtable">
              <thead>
                <tr><th>Found</th><th>What happened</th><th>Risk</th><th>Reported</th><th>People told</th><th className="num"><span className="sr-only">Edit</span></th></tr>
              </thead>
              <tbody>
                {incidents.map((i) => (
                  <tr key={i.id}>
                    <td className="nowrap">{day(i.discovered_on)}</td>
                    <td>
                      <strong>{i.summary.length > 90 ? `${i.summary.slice(0, 90)}…` : i.summary}</strong>
                      {i.people_affected != null && <div className="sub">{i.people_affected} {i.people_affected === 1 ? "person" : "people"} affected</div>}
                    </td>
                    <td><span className={"status " + (i.risk === "yes" ? "st-fail" : i.risk === "no" ? "st-active" : "st-off")}><i />{riskWord(i.risk)}</span></td>
                    <td className="nowrap">{day(i.reported_on) || <span className="muted">—</span>}</td>
                    <td className="nowrap">{day(i.notified_on) || <span className="muted">—</span>}</td>
                    <td className="num"><button className="btn btn-ghost btn-sm" onClick={() => setEditing({ ...BLANK, ...i, people_affected: i.people_affected ?? "" })}>Open</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="admin-foot">
          Customer requests (a copy of their information, or deletion) are handled from the customer's page and show in the{" "}
          <Link className="link-green" href="/audit?area=customer">audit log</Link>.
        </p>
      </section>

      {editing && <IncidentForm incident={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); router.refresh(); }} />}
    </>
  );
}

function IncidentForm({ incident, onClose, onSaved }) {
  const [f, setF] = useState(incident);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/privacy/incidents", {
      method: f.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(d.error || "That didn't save."); return; }
    toast(f.id ? "Incident updated" : "Incident recorded");
    onSaved();
  }

  return (
    <Modal title={f.id ? `Privacy incident #${f.id}` : "Record a privacy incident"} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="form-grid-2">
          <label className="field">
            <span>Date you found out</span>
            <input type="date" value={f.discovered_on || ""} onChange={set("discovered_on")} required />
          </label>
          <label className="field">
            <span>When it happened</span>
            <input value={f.occurred} onChange={set("occurred")} placeholder="e.g. around Nov 3, or unknown" />
          </label>
        </div>
        <label className="field">
          <span>What happened</span>
          <textarea rows={3} value={f.summary} onChange={set("summary")} required />
        </label>
        <div className="form-grid-2">
          <label className="field">
            <span>What personal information was involved</span>
            <input value={f.information} onChange={set("information")} placeholder="names and phone numbers of 12 customers" />
          </label>
          <label className="field">
            <span>People affected</span>
            <input type="number" min="0" value={f.people_affected} onChange={set("people_affected")} />
          </label>
        </div>
        <label className="field">
          <span>Is there a real risk of significant harm?</span>
          <select value={f.risk} onChange={set("risk")}>
            {RISK.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <span className="field-hint">
            Weigh how sensitive the information is and how likely it is to be misused. The Privacy Commissioner's{" "}
            <a className="link-green" href="https://www.priv.gc.ca/en/privacy-topics/business-privacy/breaches-and-safeguards/privacy-breaches-at-your-business/rrosh-tool/" target="_blank" rel="noreferrer">risk assessment tool</a>{" "}
            walks you through it.
          </span>
        </label>
        <label className="field">
          <span>Why you decided that</span>
          <textarea rows={2} value={f.risk_reasoning} onChange={set("risk_reasoning")} />
        </label>
        <label className="field">
          <span>What you've done about it</span>
          <textarea rows={2} value={f.steps_taken} onChange={set("steps_taken")} placeholder="changed passwords, asked the recipient to delete the email…" />
        </label>
        <div className="form-grid-2">
          <label className="field">
            <span>Reported to the Privacy Commissioner on</span>
            <input type="date" value={f.reported_on || ""} onChange={set("reported_on")} />
          </label>
          <label className="field">
            <span>People affected were told on</span>
            <input type="date" value={f.notified_on || ""} onChange={set("notified_on")} />
          </label>
        </div>
        {error && <div className="error-text" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy}>{busy ? "Saving…" : f.id ? "Save changes" : "Record it"}</button>
        </div>
      </form>
    </Modal>
  );
}
