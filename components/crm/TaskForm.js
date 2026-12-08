"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";
import { send, Opt, Field, localToday } from "./kit";
import { TASK_TYPES } from "@/lib/crm-constants";

/* Create or edit a task. `links` pre-attaches it to a deal / person / business. */
export default function TaskForm({ task, links = {}, users = [], targets, canAssign = true, onClose }) {
  const router = useRouter();
  const [f, setF] = useState({
    title: task?.title || "",
    type: task?.type || "call",
    due_date: task?.due_date ? String(task.due_date).slice(0, 10) : localToday(),
    due_time: task?.due_time || "",
    priority: task?.priority || "medium",
    assignee_id: task?.assignee_id || "",
    notes: task?.notes || "",
    target: "",
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    let l = links;
    if (f.target) {
      const [kind, id] = f.target.split(":");
      l = { opportunity_id: kind === "opp" ? id : null, contact_id: kind === "contact" ? id : null, account_id: kind === "account" ? id : null };
    }
    const r = task
      ? await send("/api/crm/tasks", "PATCH", { id: task.id, edit: true, ...f })
      : await send("/api/crm/tasks", "POST", { ...l, ...f });
    setSaving(false);
    if (r.ok) {
      toast(task ? "Task updated" : "Task added");
      router.refresh();
      onClose();
    }
  }

  return (
    <Modal title={task ? "Edit task" : "New task"} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Task">
          <input value={f.title} onChange={set("title")} required placeholder="e.g. Call Sana about the June wedding mandap" autoFocus />
        </Field>
        {!task && targets && (
          <Field label="Related to (optional)">
            <select value={f.target} onChange={set("target")}>
              <option value="">Nothing — personal to-do</option>
              {targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
        )}
        <div className="form-grid-2">
          <Field label="Type">
            <select value={f.type} onChange={set("type")}><Opt pairs={TASK_TYPES} /></select>
          </Field>
          <Field label="Priority">
            <select value={f.priority} onChange={set("priority")}><Opt pairs={[["high", "High"], ["medium", "Medium"], ["low", "Low"]]} /></select>
          </Field>
          <Field label="Due date">
            <input type="date" value={f.due_date} onChange={set("due_date")} required />
          </Field>
          <Field label="Time (optional)">
            <input type="time" value={f.due_time} onChange={set("due_time")} />
          </Field>
        </div>
        {canAssign && users.length > 0 && (
          <Field label="Assigned to">
            <select value={f.assignee_id} onChange={set("assignee_id")}>
              <option value="">Me</option>
              <Opt pairs={users.map((u) => [u.id, u.name])} />
            </select>
          </Field>
        )}
        <Field label="Notes">
          <textarea rows={2} value={f.notes} onChange={set("notes")} />
        </Field>
        <button className="btn" disabled={saving}>{saving ? "Saving…" : task ? "Save task" : "Add task"}</button>
      </form>
    </Modal>
  );
}
