"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { send, Opt, Field } from "./kit";
import { STAGES, TASK_TYPES } from "@/lib/crm-constants";

function Switch({ on, onChange, label }) {
  return (
    <label className="check-row" style={{ alignItems: "center" }}>
      <button type="button" className={"switch" + (on ? " on" : "")} onClick={() => onChange(!on)} aria-pressed={on} aria-label={label} />
      <span style={{ color: "var(--ink)" }}>{label}</span>
    </label>
  );
}

export default function CrmSettings({ crm, templates, users = [], isAdmin }) {
  const router = useRouter();
  const [s, setS] = useState(crm);
  const [tab, setTab] = useState("pipeline");
  const [editing, setEditing] = useState(null);

  async function save(patch, msg = "Saved") {
    const r = await send("/api/crm/settings", "PATCH", patch);
    if (r.ok) { toast(msg); router.refresh(); }
  }
  async function saveTpl(e) {
    e.preventDefault();
    const r = await send("/api/crm/cadences", editing.id ? "PATCH" : "POST", editing);
    if (r.ok) { toast("Cadence saved — applies to new enrolments"); setEditing(null); router.refresh(); }
  }

  return (
    <>
      <div className="tabs">
        {[["pipeline", "Pipeline & forecast"], ["cadences", "Cadences"], ["automation", "Automation"], ["access", "Permissions & margins"]].map(([k, l]) => (
          <button key={k} className={"tab" + (tab === k ? " on" : "")} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === "pipeline" && (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          {["b2b", "b2c"].map((p) => (
            <div className="card" key={p}>
              <div className="card-title">{p.toUpperCase()} stage probability (%)</div>
              {STAGES[p].map((st) => (
                <div className="catalog-row" key={st.key}>
                  <span style={{ flex: 1, fontSize: 13 }}>{st.label}</span>
                  <input className="price-in" type="number" min="0" max="100" value={s.probabilities[p][st.key]}
                    onChange={(e) => setS({ ...s, probabilities: { ...s.probabilities, [p]: { ...s.probabilities[p], [st.key]: e.target.value } } })} />
                </div>
              ))}
              <button className="btn btn-sm" style={{ marginTop: 10 }} onClick={() => save({ probabilities: s.probabilities }, "Probabilities saved — forecasts updated")}>Save</button>
            </div>
          ))}
        </div>
      )}

      {tab === "cadences" && (
        <>
          <button className="btn btn-sm" style={{ marginBottom: 12 }} onClick={() => setEditing({ name: "", pipeline: "b2b", business_days: true, steps: [{ day: 1, type: "call", title: "" }] })}>+ New cadence</button>
          <div className="grid grid-2" style={{ alignItems: "start" }}>
            {templates.map((t) => (
              <div className="card" key={t.id} style={!t.active ? { opacity: 0.55 } : undefined}>
                <div className="card-title">{t.name} <span className="spacer" />
                  <span className="pill pill-gray">{t.pipeline.toUpperCase()}</span>
                  {t.is_default && <span className="pill pill-green" style={{ marginLeft: 6 }}>Default</span>}</div>
                <div className="muted" style={{ marginBottom: 6 }}>{t.business_days ? "Business days (skips weekends)" : "Calendar days"}</div>
                <div className="timeline">{(t.steps || []).map((st, i) => <div className="tl-item" key={i}><div className="tl-text"><strong>Day {st.day}</strong> · {st.title}</div></div>)}</div>
                <div className="quick-actions" style={{ marginTop: 8 }}>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditing({ ...t })}>Edit</button>
                  {!t.is_default && <button className="btn btn-ghost btn-sm" onClick={async () => { await send("/api/crm/cadences", "PATCH", { id: t.id, make_default: true }); router.refresh(); }}>Make default</button>}
                  <button className="btn btn-ghost btn-sm" onClick={async () => { await send("/api/crm/cadences", "PATCH", { id: t.id, active: !t.active }); router.refresh(); }}>{t.active ? "Disable" : "Enable"}</button>
                </div>
              </div>
            ))}
          </div>
          {editing && (
            <div className="card" style={{ marginTop: 14 }}>
              <form className="stack" onSubmit={saveTpl}>
                <div className="form-grid-2">
                  <Field label="Name"><input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} required /></Field>
                  <Field label="Pipeline"><select value={editing.pipeline} disabled={!!editing.id} onChange={(e) => setEditing({ ...editing, pipeline: e.target.value })}><Opt pairs={[["b2b", "B2B"], ["b2c", "B2C"]]} /></select></Field>
                </div>
                <Switch on={editing.business_days} onChange={(v) => setEditing({ ...editing, business_days: v })} label="Count business days only (skip Saturday & Sunday)" />
                <table className="li-table"><thead><tr><th style={{ width: 80 }}>Day</th><th style={{ width: 190 }}>Type</th><th>Step</th><th /></tr></thead>
                  <tbody>{editing.steps.map((st, i) => (
                    <tr key={i}>
                      <td><input type="number" min="1" value={st.day} onChange={(e) => { const x = [...editing.steps]; x[i] = { ...st, day: e.target.value }; setEditing({ ...editing, steps: x }); }} /></td>
                      <td><select value={st.type} onChange={(e) => { const x = [...editing.steps]; x[i] = { ...st, type: e.target.value }; setEditing({ ...editing, steps: x }); }}><Opt pairs={TASK_TYPES} /></select></td>
                      <td><input value={st.title} onChange={(e) => { const x = [...editing.steps]; x[i] = { ...st, title: e.target.value }; setEditing({ ...editing, steps: x }); }} /></td>
                      <td><button type="button" className="btn btn-danger" onClick={() => setEditing({ ...editing, steps: editing.steps.filter((_, j) => j !== i) })}>✕</button></td>
                    </tr>))}</tbody></table>
                <div className="quick-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ ...editing, steps: [...editing.steps, { day: (Number(editing.steps.at(-1)?.day) || 0) + 2, type: "call", title: "" }] })}>+ Step</button>
                  <button className="btn btn-sm">Save cadence</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </form>
            </div>
          )}
        </>
      )}

      {tab === "automation" && (
        <div className="card stack">
          <Switch on={s.auto_enroll_webform} onChange={(v) => { setS({ ...s, auto_enroll_webform: v }); save({ auto_enroll_webform: v }); }}
            label="Start the default B2C cadence automatically for every web-form inquiry" />
          <Field label="New web-form inquiries are assigned to" hint="They also appear for everyone under “Mine + unassigned” until someone owns them">
            <select value={s.webform_owner_id || ""} onChange={(e) => { setS({ ...s, webform_owner_id: e.target.value }); save({ webform_owner_id: e.target.value || null }); }}>
              <option value="">Nobody — leave unassigned</option><Opt pairs={users.map((u) => [String(u.id), u.name])} />
            </select>
          </Field>
          <Switch on={s.occasion_reminders} onChange={(v) => { setS({ ...s, occasion_reminders: v }); save({ occasion_reminders: v }); }}
            label="Create reminder tasks before customers' birthdays, anniversaries and saved occasions" />
          <div className="form-grid-2">
            <Field label="Remind this many days before an occasion"><input type="number" min="1" max="60" value={s.occasion_lead_days} onChange={(e) => setS({ ...s, occasion_lead_days: e.target.value })} onBlur={() => save({ occasion_lead_days: s.occasion_lead_days })} /></Field>
            <Field label="VIP after lifetime value of ($)" hint="Or 6+ orders"><input type="number" min="0" value={s.vip_lifetime_value} onChange={(e) => setS({ ...s, vip_lifetime_value: e.target.value })} onBlur={() => save({ vip_lifetime_value: s.vip_lifetime_value })} /></Field>
          </div>
          <div className="muted">Nothing is ever sent to customers automatically — cadences and reminders create tasks and email drafts for your team. External sending needs an authorised email integration, recorded consent and a workflow you switch on.</div>
        </div>
      )}

      {tab === "access" && (
        <div className="card stack">
          {!isAdmin && <div className="calc-warning">Only the owner can change these.</div>}
          <Switch on={s.staff_view_all} onChange={(v) => isAdmin && (setS({ ...s, staff_view_all: v }), save({ staff_view_all: v }))}
            label="Staff can see every lead and deal (off = only their own and unassigned ones)" />
          <Switch on={s.staff_can_export} onChange={(v) => isAdmin && (setS({ ...s, staff_can_export: v }), save({ staff_can_export: v }))}
            label="Staff can export CSV reports" />
          <div className="form-grid-2">
            <Field label="Warn when a quote's margin is below (%)" hint="Shown in the calculator — never blocks quoting"><input type="number" min="0" max="95" disabled={!isAdmin} value={s.margin_warning_pct} onChange={(e) => setS({ ...s, margin_warning_pct: e.target.value })} onBlur={() => isAdmin && save({ margin_warning_pct: s.margin_warning_pct })} /></Field>
            <Field label="Target gross margin for recommended prices (%)"><input type="number" min="1" max="95" disabled={!isAdmin} value={s.target_margin_pct} onChange={(e) => setS({ ...s, target_margin_pct: e.target.value })} onBlur={() => isAdmin && save({ target_margin_pct: s.target_margin_pct })} /></Field>
          </div>
          <div className="muted">Roles: <strong>Admin</strong> (owner) — everything. <strong>Manager</strong> — all leads and deals, pipeline settings, cadences, targets, contracts, pricing agreements and exports. <strong>Staff</strong> — their own and unassigned leads, deals and tasks. Change a person's role on the Team page.</div>
        </div>
      )}
    </>
  );
}
