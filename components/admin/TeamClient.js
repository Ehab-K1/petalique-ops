"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { money } from "../ui";
import { Modal, toast, CopyButton } from "../client";
import { MoreMenu } from "../crm/kit";
import { initials } from "@/lib/when";
import { IconPlus, IconShield } from "../icons";

const ROLES = [
  ["staff", "Staff", "Orders, customers, the planner and their own sales leads."],
  ["manager", "Manager", "Runs the floor: every lead, targets and pricing, plus what you switch on for managers."],
  ["admin", "Admin", "Everything, including this page, Settings, backups and the trash."],
];
const roleWord = (r) => (ROLES.find(([k]) => k === r) || [])[1] || r;

const REASONS = {
  "wrong password": "Wrong password",
  "wrong current password": "Wrong password",
  "wrong code": "Wrong two-step code",
  throttled: "Blocked: too many tries",
  locked: "Locked out",
  deactivated: "Access off",
};
const SHOW = 12;

/* 16 readable characters in four groups (19 with dashes) — no 0/O or 1/l to misread.
   It's temporary: the person chooses their own at first sign-in. */
function makePassword() {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint32Array(16);
  crypto.getRandomValues(bytes);
  const c = Array.from(bytes, (n) => abc[n % abc.length]).join("");
  return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}-${c.slice(12)}`;
}

function shareText(email, password) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `Sign in at ${origin}/login\nEmail: ${email}\nTemporary password: ${password}\n\nYou'll choose your own password when you first sign in.`;
}

export default function TeamClient({ people, signIns, summary, me }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [pwFor, setPwFor] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [everyone, setEveryone] = useState(false);
  const [resetFor, setResetFor] = useState(null);
  const [filter, setFilter] = useState("all");
  const [all, setAll] = useState(false);

  async function api(method, body, okText) {
    const res = await fetch("/api/users", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      if (okText) toast(okText);
      router.refresh();
    } else {
      toast(d.error || "That didn't save. Try again.", "err");
    }
    return { ok: res.ok, d };
  }

  const month = summary.monthLabel.split(" ")[0];
  const matching = filter === "failed" ? signIns.filter((e) => !e.ok) : signIns;
  const shown = all ? matching : matching.slice(0, SHOW);
  const failedCount = signIns.filter((e) => !e.ok).length;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Team</div>
          <div className="page-sub">Who can sign in, what each role allows, and how {month} is going for everyone.</div>
        </div>
        <div className="detail-actions">
          <Link href="/settings?tab=roles" className="btn btn-ghost btn-sm">
            <IconShield size={14} /> Roles &amp; permissions
          </Link>
          <MoreMenu label="More for the team" items={[
            { label: "Sign everyone else out", onClick: () => setEveryone(true) },
            { label: "Full sign-in history", href: "/audit?area=signin" },
            { label: "Audit log", href: "/audit" },
          ]} />
          <button className="btn btn-sm" onClick={() => setAdding(true)}>
            <IconPlus size={14} /> Add person
          </button>
        </div>
      </div>

      <div className="kpis report-figs">
        <div className="kpi">
          <div className="kpi-label">People with access</div>
          <div className="kpi-value">{summary.active}</div>
          <div className="kpi-sub">of {summary.total} on the team</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Signed in this week</div>
          <div className="kpi-value">{summary.signedIn}</div>
          <div className="kpi-sub">{summary.signIns} sign-in{summary.signIns === 1 ? "" : "s"} in 7 days</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Failed sign-ins</div>
          <div className="kpi-value" style={summary.failed >= 5 ? { color: "var(--bad)" } : undefined}>{summary.failed}</div>
          <div className="kpi-sub">{summary.failed ? "in the last 7 days" : "none in the last 7 days"}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Commission, {month}</div>
          <div className="kpi-value">{money(summary.commission)}</div>
          <div className="kpi-sub">on {money(summary.delivered)} delivered</div>
        </div>
      </div>

      <section className="card admin-card">
        <div className="card-title">
          People
          <span className="spacer" />
          <Link className="link-green" href="/reports?view=team">Team report</Link>
        </div>
        <div className="table-wrap">
          <table className="dtable people-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Access</th>
                <th>Last sign-in</th>
                <th className="num">Delivered in {month}</th>
                <th className="num">Commission</th>
                <th className="num"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => {
                const self = p.id === me;
                return (
                  <tr key={p.id} className={p.active ? "" : "is-off"}>
                    <td>
                      <span className="cust-name">
                        <span className={"monogram" + (p.active ? "" : " off")} aria-hidden="true">{initials(p.name)}</span>
                        <span>
                          <strong>{p.name}</strong>{self && <span className="muted"> (you)</span>}
                          <div className="sub">{p.email}</div>
                        </span>
                      </span>
                    </td>
                    <td>
                      <span className={"role-word r-" + p.role}>{roleWord(p.role)}</span>
                      {p.openOrders > 0 && <div className="sub">{p.openOrders} open order{p.openOrders === 1 ? "" : "s"}</div>}
                    </td>
                    <td>
                      {!p.active
                        ? <span className="status st-off"><i />Access off</span>
                        : p.lastSeen
                          ? <span className="status st-active"><i />Active</span>
                          : <span className="status st-pending"><i />Not signed in yet</span>}
                      {p.active && (
                        <div className={"sub" + (!p.has2fa && p.needs2fa ? " warn-text" : "")}>
                          {p.has2fa ? "Two-step on" : p.needs2fa ? "Two-step needed at next sign-in" : "No two-step"}
                        </div>
                      )}
                      {p.active && p.tempPassword && <div className="sub">On a temporary password</div>}
                      {p.failed7 > 0 && <div className="sub warn-text">{p.failed7} failed attempt{p.failed7 === 1 ? "" : "s"} this week</div>}
                    </td>
                    <td>
                      {p.lastSeen
                        ? <><span title={p.lastSeenFull}>{p.lastSeen}</span>{p.device && <div className="sub">{p.device}</div>}</>
                        : <span className="muted">Never</span>}
                    </td>
                    <td className="num">
                      {p.sales ? money(p.sales) : <span className="muted">—</span>}
                      {p.orders > 0 && <div className="sub">{p.orders} order{p.orders === 1 ? "" : "s"}</div>}
                    </td>
                    <td className="num">
                      {p.commissionPct ? (
                        <>
                          {money(p.commission)}
                          <div className="sub">{p.commissionPct}% of sales</div>
                        </>
                      ) : p.role === "admin"
                        ? <span className="muted">—</span>
                        : <button className="link-btn" onClick={() => setEditing(p)}>Set a rate</button>}
                    </td>
                    <td className="num">
                      <MoreMenu label={`More for ${p.name}`} items={[
                        { label: "Edit name, role and commission", onClick: () => setEditing(p) },
                        self ? { label: "Change my password", href: "/account" } : { label: "Set a temporary password", onClick: () => setPwFor(p) },
                        !self && p.has2fa && { label: "Reset two-step sign-in", onClick: () => setResetFor(p) },
                        { label: self ? "Sign out my other devices" : "Sign out everywhere", onClick: () => api("PATCH", { id: p.id, signOut: true }, self ? "Your other devices are signed out" : `${p.name} is signed out everywhere`) },
                        !self && (p.active
                          ? { label: "Turn access off", onClick: () => api("PATCH", { id: p.id, active: false }, `${p.name} can't sign in any more`) }
                          : { label: "Turn access back on", onClick: () => api("PATCH", { id: p.id, active: true }, `${p.name} can sign in again`) }),
                        !self && { label: "Remove from team", danger: true, onClick: () => setRemoving(p) },
                      ]} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card admin-card">
        <div className="card-title">
          Sign-in history
          <span className="spacer" />
          <div className="seg seg-sm" role="group" aria-label="Show sign-ins">
            <button type="button" className={filter === "all" ? "on" : ""} onClick={() => { setFilter("all"); setAll(false); }}>All</button>
            <button type="button" className={filter === "failed" ? "on" : ""} onClick={() => { setFilter("failed"); setAll(false); }}>
              Failed{failedCount ? ` (${failedCount})` : ""}
            </button>
          </div>
        </div>
        {matching.length === 0 ? (
          <div className="empty">
            {filter === "failed" ? "No failed sign-ins in this list." : "Sign-ins appear here from the next time someone signs in."}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="dtable compact">
              <thead>
                <tr><th>When</th><th>Person</th><th>Result</th><th>Device</th><th>Network</th></tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={e.id}>
                    <td><span title={e.whenFull}>{e.when}</span></td>
                    <td>
                      {e.who}
                      {!e.known && <div className="sub">not on the team</div>}
                    </td>
                    <td>
                      {e.ok
                        ? <span className="status st-active"><i />Signed in</span>
                        : <span className={"status " + (e.reason === "deactivated" ? "st-off" : "st-fail")}><i />{REASONS[e.reason] || "Failed"}</span>}
                    </td>
                    <td>{e.device || <span className="muted">Unknown</span>}{e.changing && <div className="sub">changing their password</div>}</td>
                    <td className="mono-ish">{e.ip || <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {matching.length > SHOW && (
          <div className="table-more">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${matching.length}`}
            </button>
          </div>
        )}
        <p className="admin-foot">
          Eight wrong passwords in 15 minutes locks that email for 15 minutes. A new password, or turning access off,
          signs the person out on every device at once. <Link className="link-green" href="/audit?area=signin">Full history</Link>
        </p>
      </section>

      {adding && <AddPerson onClose={() => setAdding(false)} onAdded={() => router.refresh()} />}
      {editing && <EditPerson person={editing} self={editing.id === me} onClose={() => setEditing(null)} api={api} />}
      {pwFor && <NewPassword person={pwFor} onClose={() => setPwFor(null)} api={api} />}
      {removing && (
        <Modal title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <div className="stack">
            <p>
              Their login is deleted. Orders they sold stay, marked unassigned, and the audit log keeps
              their history. Turning access off does the same without losing who sold what.
            </p>
            <div className="modal-actions">
              <button className="btn btn-ghost" onClick={() => setRemoving(null)}>Keep</button>
              {removing.active && (
                <button className="btn btn-ghost" onClick={async () => {
                  const r = await api("PATCH", { id: removing.id, active: false }, `${removing.name} can't sign in any more`);
                  if (r.ok) setRemoving(null);
                }}>Turn access off instead</button>
              )}
              <button className="btn btn-bad" onClick={async () => {
                const r = await api("DELETE", { id: removing.id }, `${removing.name} removed from the team`);
                if (r.ok) setRemoving(null);
              }}>Remove</button>
            </div>
          </div>
        </Modal>
      )}
      {resetFor && (
        <Modal title={`Reset ${resetFor.name}'s two-step sign-in?`} onClose={() => setResetFor(null)}>
          <div className="stack">
            <p>
              Use this when they've lost their phone and their recovery codes. They're signed out everywhere and set
              two-step sign-in up again at their next sign-in{resetFor.needs2fa ? "" : ", if they choose to"}.
            </p>
            <div className="modal-actions">
              <button className="btn btn-ghost" onClick={() => setResetFor(null)}>Cancel</button>
              <button className="btn btn-bad" onClick={async () => {
                const r = await api("PATCH", { id: resetFor.id, reset2fa: true }, `${resetFor.name}'s two-step sign-in is reset`);
                if (r.ok) setResetFor(null);
              }}>Reset it</button>
            </div>
          </div>
        </Modal>
      )}
      {everyone && (
        <Modal title="Sign everyone else out?" onClose={() => setEveryone(false)}>
          <div className="stack">
            <p>
              Every other person is signed out on every phone and computer straight away. They can sign back in
              with their password. Use it after a lost phone or a change in staff.
            </p>
            <div className="modal-actions">
              <button className="btn btn-ghost" onClick={() => setEveryone(false)}>Cancel</button>
              <button className="btn" onClick={async () => {
                const r = await api("PATCH", { signOutAll: true });
                if (r.ok) {
                  toast(r.d.count ? `Signed out ${r.d.count} ${r.d.count === 1 ? "person" : "people"}` : "Nobody else was signed in");
                  setEveryone(false);
                }
              }}>Sign everyone else out</button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

function RolePick({ value, onChange, disabled }) {
  return (
    <div className="role-pick" role="radiogroup" aria-label="Role">
      {ROLES.map(([k, label, desc]) => (
        <label key={k} className={"role-opt" + (value === k ? " on" : "") + (disabled ? " disabled" : "")}>
          <input type="radio" name="role" value={k} checked={value === k} disabled={disabled}
            onChange={() => onChange(k)} />
          <span className="role-opt-name">{label}</span>
          <span className="role-opt-desc">{desc}</span>
        </label>
      ))}
    </div>
  );
}

function AddPerson({ onClose, onAdded }) {
  const [f, setF] = useState({ name: "", email: "", role: "staff", commission_pct: "", password: makePassword() });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const res = await fetch("/api/users", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(d.error || "Couldn't add them. Try again."); return; }
    setMade({ ...f });
    onAdded();
  }

  const close = onClose;

  if (made) {
    return (
      <Modal title={`${made.name.split(" ")[0]} is on the team`} onClose={close}>
        <div className="stack">
          <p>Send these sign-in details privately, by text or in person. The temporary password isn't shown again.</p>
          <pre className="share-creds">{shareText(made.email, made.password)}</pre>
          <div className="modal-actions">
            <CopyButton text={shareText(made.email, made.password)} label="Copy sign-in details" toastText="Sign-in details copied" />
            <button className="btn" onClick={close}>Done</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Add a person" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="form-grid-2">
          <label className="field">
            <span>Name</span>
            <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus />
          </label>
          <label className="field">
            <span>Email they'll sign in with</span>
            <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
          </label>
        </div>
        <div className="field">
          <span className="field-label">Role</span>
          <RolePick value={f.role} onChange={(role) => setF({ ...f, role })} />
        </div>
        <div className="form-grid-2">
          <label className="field">
            <span>Temporary password</span>
            <div className="input-with-action">
              <input value={f.password} minLength={15} maxLength={128} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="off" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, password: makePassword() })}>New one</button>
            </div>
            <span className="field-hint">They choose their own at their first sign-in.</span>
          </label>
          <label className="field">
            <span>Commission on delivered sales, %</span>
            <input type="number" min="0" max="100" step="0.5" value={f.commission_pct} placeholder="0"
              onChange={(e) => setF({ ...f, commission_pct: e.target.value })} />
          </label>
        </div>
        {error && <div className="error-text" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn" type="submit" disabled={busy}>{busy ? "Adding…" : "Add person"}</button>
        </div>
      </form>
    </Modal>
  );
}

function EditPerson({ person, self, onClose, api }) {
  const [f, setF] = useState({ name: person.name, role: person.role, commission_pct: String(person.commissionPct || "") });
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    const body = { id: person.id, name: f.name, commission_pct: Number(f.commission_pct) || 0 };
    if (!self && f.role !== person.role) body.role = f.role;
    const r = await api("PATCH", body, "Saved");
    setBusy(false);
    if (r.ok) onClose();
  }

  return (
    <Modal title={`Edit ${person.name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label className="field">
          <span>Name</span>
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus />
        </label>
        <div className="field">
          <span className="field-label">Role{self ? " (another admin can change yours)" : ""}</span>
          <RolePick value={f.role} onChange={(role) => setF({ ...f, role })} disabled={self} />
        </div>
        <label className="field">
          <span>Commission on delivered sales, %</span>
          <input type="number" min="0" max="100" step="0.5" value={f.commission_pct} placeholder="0"
            onChange={(e) => setF({ ...f, commission_pct: e.target.value })} />
          <span className="field-hint">Worked out on orders they sold once they're delivered or picked up. Shows in Reports → Team.</span>
        </label>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn" type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

function NewPassword({ person, onClose, api }) {
  const [pw, setPw] = useState(makePassword);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    const r = await api("PATCH", { id: person.id, password: pw });
    setBusy(false);
    if (r.ok) setDone(true);
  }

  if (done) {
    return (
      <Modal title={`Temporary password for ${person.name}`} onClose={onClose}>
        <div className="stack">
          <p>{person.name.split(" ")[0]} is signed out everywhere and will choose their own password at the next sign-in. Send these details privately.</p>
          <pre className="share-creds">{shareText(person.email, pw)}</pre>
          <div className="modal-actions">
            <CopyButton text={shareText(person.email, pw)} label="Copy sign-in details" toastText="Sign-in details copied" />
            <button className="btn" onClick={onClose}>Done</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={`Set a temporary password for ${person.name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label className="field">
          <span>Temporary password</span>
          <div className="input-with-action">
            <input value={pw} minLength={15} maxLength={128} onChange={(e) => setPw(e.target.value)} required autoFocus autoComplete="off" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPw(makePassword())}>New one</button>
          </div>
          <span className="field-hint">
            They're signed out on every device, and choose their own password the next time they sign in.
          </span>
        </label>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn" type="submit" disabled={busy}>{busy ? "Saving…" : "Set password"}</button>
        </div>
      </form>
    </Modal>
  );
}
