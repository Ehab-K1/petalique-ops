"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";
import { send, Opt, Field, localToday } from "./kit";
import { ACTIVITY_TYPES, OUTCOMES, CALL_TYPES } from "@/lib/crm-constants";

function plusDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  if (n > 0) while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function nowLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

/*
 * Log an outreach touch in under ten seconds, then schedule the next one
 * without leaving the dialog.
 *  context: { opportunity_id, contact_id, account_id, customer_id, label }
 *  targets: optional [{ value: "opp:12", label }] when no context is given
 */
export default function LogActivity({ context, targets, task, defaultType, onClose, onDone }) {
  const router = useRouter();
  const [f, setF] = useState({
    target: "",
    type: defaultType || (task?.type === "email" ? "email" : task?.type === "message" ? "whatsapp" : task?.type === "meeting" ? "meeting" : "cold_call"),
    outcome: "",
    occurred_at: nowLocal(),
    notes: "",
    next_action: "",
    follow_up_date: "",
    follow_up_type: "call",
    pause_cadence: false,
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const isCall = CALL_TYPES.includes(f.type);

  async function submit(e) {
    e.preventDefault();
    let ctx = context || {};
    if (!context && f.target) {
      const [kind, id] = f.target.split(":");
      ctx = { opportunity_id: kind === "opp" ? id : null, contact_id: kind === "contact" ? id : null, account_id: kind === "account" ? id : null, customer_id: kind === "customer" ? id : null };
    }
    if (!ctx.opportunity_id && !ctx.contact_id && !ctx.account_id && !ctx.customer_id) {
      toast("Pick who this was with", "err");
      return;
    }
    setSaving(true);
    const r = await send("/api/crm/activities", "POST", {
      ...ctx, type: f.type, outcome: f.outcome, occurred_at: new Date(f.occurred_at).toISOString(),
      notes: f.notes, next_action: f.next_action, follow_up_date: f.follow_up_date,
      follow_up_type: f.follow_up_type, pause_cadence: f.pause_cadence, task_id: task?.id,
    });
    setSaving(false);
    if (r.ok) {
      toast(f.follow_up_date ? "Logged — next follow-up scheduled" : "Activity logged");
      router.refresh();
      onDone?.(r.data);
      onClose();
    }
  }

  return (
    <Modal title={`Log activity${context?.label ? ` — ${context.label}` : ""}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {!context && (
          <Field label="With">
            <select value={f.target} onChange={set("target")} required>
              <option value="">Choose a deal, lead or business…</option>
              {(targets || []).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
        )}
        {task && <div className="muted">Completing task: <strong>{task.title}</strong></div>}
        <div className="chip-group">
          {ACTIVITY_TYPES.map(([k, l]) => (
            <button type="button" key={k} className={"chip" + (f.type === k ? " on" : "")} onClick={() => setF({ ...f, type: k })}>{l}</button>
          ))}
        </div>
        <div className="form-grid-2">
          <Field label={isCall ? "Call outcome" : "Outcome"}>
            <select value={f.outcome} onChange={set("outcome")}>
              <option value="">—</option>
              <Opt pairs={isCall ? OUTCOMES.filter(([k]) => k !== "replied") : OUTCOMES.filter(([k]) => !["no_answer", "voicemail", "gatekeeper", "wrong_number"].includes(k))} />
            </select>
          </Field>
          <Field label="When">
            <input type="datetime-local" value={f.occurred_at} onChange={set("occurred_at")} />
          </Field>
        </div>
        <Field label="Notes">
          <textarea rows={3} value={f.notes} onChange={set("notes")} placeholder="What was said, objections, budget, dates, colours…" />
        </Field>
        <div className="form-section">Next step</div>
        <Field label="Next action">
          <input value={f.next_action} onChange={set("next_action")} placeholder="e.g. Send weekly arrangement pricing" />
        </Field>
        <div className="form-grid-2">
          <Field label="Follow up on">
            <input type="date" value={f.follow_up_date} min={localToday()} onChange={set("follow_up_date")} />
          </Field>
          <Field label="Follow-up type">
            <select value={f.follow_up_type} onChange={set("follow_up_type")}>
              <Opt pairs={[["call", "Call"], ["email", "Email"], ["message", "Message"], ["meeting", "Meeting"], ["quote_follow_up", "Quote follow-up"], ["proposal_follow_up", "Proposal follow-up"]]} />
            </select>
          </Field>
        </div>
        <div className="chip-group">
          {[["Tomorrow", 1], ["In 2 days", 2], ["Next week", 7], ["In 2 weeks", 14]].map(([l, n]) => (
            <button type="button" key={l} className="chip" onClick={() => setF({ ...f, follow_up_date: plusDays(n) })}>{l}</button>
          ))}
        </div>
        <label className="check-row">
          <input type="checkbox" checked={f.pause_cadence} onChange={set("pause_cadence")} />
          <span>They replied — pause the automated cadence so I can handle this personally</span>
        </label>
        <button className="btn" disabled={saving}>{saving ? "Saving…" : "Log activity"}</button>
      </form>
    </Modal>
  );
}
