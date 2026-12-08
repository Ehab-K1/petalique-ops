"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast, toastUndo } from "../client";
import { send, dateLabel, localToday } from "./kit";
import { TASK_LABEL } from "@/lib/crm-constants";
import LogActivity from "./LogActivity";
import TaskForm from "./TaskForm";
import { IconCheck } from "../icons";

/* Compact task list with one-click complete, reschedule and "log & complete". */
export default function TaskList({ tasks, users = [], showLink = false, empty = "No open tasks." }) {
  const router = useRouter();
  const today = localToday();
  const [logTask, setLogTask] = useState(null);
  const [editTask, setEditTask] = useState(null);

  async function complete(t) {
    const r = await send("/api/crm/tasks", "PATCH", { id: t.id, status: t.status === "done" ? "open" : "done" });
    if (r.ok) {
      if (t.status !== "done") toastUndo("Task completed", async () => { await send("/api/crm/tasks", "PATCH", { id: t.id, status: "open" }); router.refresh(); });
      router.refresh();
    }
  }
  async function snooze(t, days) {
    const d = new Date(); d.setDate(d.getDate() + days);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const r = await send("/api/crm/tasks", "PATCH", { id: t.id, reschedule: true, due_date: iso });
    if (r.ok) { toast(`Moved to ${dateLabel(iso, today)}`); router.refresh(); }
  }

  if (!tasks.length) return <div className="empty" style={{ padding: "10px 0" }}>{empty}</div>;
  return (
    <>
      {tasks.map((t) => {
        const due = t.due_date ? String(t.due_date).slice(0, 10) : "";
        const overdue = due && due < today && t.status === "open";
        const link = t.opportunity_id ? `/crm/opportunities/${t.opportunity_id}` : t.contact_id ? `/crm/contacts/${t.contact_id}` : t.account_id ? `/crm/accounts/${t.account_id}` : t.order_id ? `/orders/${t.order_id}` : t.contract_id ? `/crm/contracts?open=${t.contract_id}` : t.customer_id ? `/customers/${t.customer_id}` : null;
        const canLog = ["call", "email", "message", "meeting", "quote_follow_up", "proposal_follow_up"].includes(t.type) && (t.opportunity_id || t.contact_id || t.account_id || t.customer_id);
        return (
          <div key={t.id} className={"task-row" + (t.status === "done" ? " is-done" : "")}>
            <button className={"task-check" + (t.status === "done" ? " done" : "")} onClick={() => complete(t)} aria-label={t.status === "done" ? "Mark not done" : "Mark done"}>
              {t.status === "done" && <IconCheck size={12} />}
            </button>
            <div className="task-main">
              <div className="task-title">{t.title}</div>
              <div className="task-sub">
                <span style={overdue ? { color: "var(--rust)", fontWeight: 600 } : undefined}>{due ? dateLabel(due, today) : "No date"}{t.due_time ? ` · ${t.due_time}` : ""}</span>
                {" · "}{TASK_LABEL[t.type] || t.type}
                {t.assignee_name ? ` · ${t.assignee_name}` : ""}
                {t.status === "paused" ? " · cadence paused" : ""}
                {t.enrollment_id ? " · cadence step" : ""}
                {showLink && link && t.related_label && <> · <Link className="link-green" href={link}>{t.related_label}</Link></>}
              </div>
            </div>
            <div className="task-side">
              {t.priority === "high" && <span className="pill pill-rust">High</span>}
              {canLog && t.status === "open" && <button className="btn btn-ghost btn-sm" onClick={() => setLogTask(t)}>Log &amp; complete</button>}
              {t.status === "open" && <>
                <button className="btn btn-ghost btn-sm" onClick={() => snooze(t, 1)} title="Move to tomorrow">+1d</button>
                <button className="btn btn-ghost btn-sm" onClick={() => setEditTask(t)}>Edit</button>
              </>}
            </div>
          </div>
        );
      })}
      {logTask && (
        <LogActivity task={logTask}
          context={{ opportunity_id: logTask.opportunity_id, contact_id: logTask.contact_id, account_id: logTask.account_id, customer_id: logTask.customer_id, label: logTask.related_label }}
          onClose={() => setLogTask(null)} />
      )}
      {editTask && <TaskForm task={editTask} users={users} onClose={() => setEditTask(null)} />}
    </>
  );
}
