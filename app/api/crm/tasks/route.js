import { route, fail, int, str, dateOrNull, oneOf } from "@/lib/api";
import { canTouch, can } from "@/lib/permissions";
import { refreshNextFollowUp } from "@/lib/crm";
import { TASK_TYPES } from "@/lib/crm-constants";
import { logActivity } from "@/lib/activity";

const TYPES = TASK_TYPES.map(([k]) => k);

async function resolveLinks(sql, b) {
  let oppId = int(b.opportunity_id), accountId = int(b.account_id), contactId = int(b.contact_id), customerId = int(b.customer_id);
  if (oppId) {
    const [o] = await sql`SELECT account_id, contact_id, customer_id FROM opportunities WHERE id = ${oppId}`;
    if (o) { accountId = accountId || o.account_id; contactId = contactId || o.contact_id; customerId = customerId || o.customer_id; }
  }
  return { oppId, accountId, contactId, customerId };
}

export const POST = route(async ({ user, sql, crm, body: b }) => {
  const title = str(b.title, 200);
  if (!title) fail(400, "Give the task a title.");
  const due = dateOrNull(b.due_date);
  if (!due) fail(400, "Pick a due date.");
  let assignee = int(b.assignee_id) || user.id;
  if (assignee !== user.id && !can(user, "crm.reassign", crm)) assignee = user.id;
  const l = await resolveLinks(sql, b);
  if (l.oppId) {
    const [o] = await sql`SELECT owner_id FROM opportunities WHERE id = ${l.oppId} AND deleted_at IS NULL`;
    if (!o || !canTouch(user, crm, o)) fail(404, "Deal not found.");
  }
  const [t] = await sql`INSERT INTO tasks (title, type, due_date, due_time, priority, assignee_id, opportunity_id, account_id,
      contact_id, customer_id, order_id, contract_id, po_id, notes, created_by)
    VALUES (${title}, ${oneOf(b.type, TYPES, "todo")}, ${due}, ${str(b.due_time, 10)}, ${oneOf(b.priority, ["high", "medium", "low"], "medium")},
      ${assignee}, ${l.oppId}, ${l.accountId}, ${l.contactId}, ${l.customerId}, ${int(b.order_id)}, ${int(b.contract_id)},
      ${int(b.po_id)}, ${str(b.notes, 2000)}, ${user.id})
    RETURNING id`;
  if (l.oppId) await refreshNextFollowUp(sql, l.oppId);
  return { ok: true, id: t.id };
});

export const PATCH = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [t] = await sql`SELECT * FROM tasks WHERE id = ${id} AND deleted_at IS NULL`;
  if (!t) fail(404, "Task not found.");
  if (!canTouch(user, crm, t, "assignee_id")) fail(403, "This task is assigned to someone else.");

  if (b.status) {
    const status = oneOf(b.status, ["open", "done", "cancelled"], "open");
    await sql`UPDATE tasks SET status = ${status}, completed_at = ${status === "done" ? new Date().toISOString() : null}, updated_at = now() WHERE id = ${id}`;
    if (status === "done" && t.type === "contract_renewal" && t.contract_id) {
      await logActivity(sql, user, "completed", "contract", t.contract_id, `completed renewal follow-up`);
    }
  }
  if (b.reschedule) {
    const due = dateOrNull(b.due_date);
    if (!due) fail(400, "Pick a new date.");
    await sql`UPDATE tasks SET due_date = ${due}, due_time = ${str(b.due_time ?? t.due_time, 10)}, status = CASE WHEN status = 'done' THEN status ELSE 'open' END, updated_at = now() WHERE id = ${id}`;
  }
  if (b.edit) {
    const due = dateOrNull(b.due_date) || t.due_date;
    let assignee = int(b.assignee_id) || t.assignee_id;
    if (assignee !== t.assignee_id && !can(user, "crm.reassign", crm) && assignee !== user.id) fail(403, "Only a manager can assign tasks to others.");
    await sql`UPDATE tasks SET title = ${str(b.title, 200) || t.title}, type = ${oneOf(b.type, TYPES, t.type)}, due_date = ${due},
      due_time = ${str(b.due_time, 10)}, priority = ${oneOf(b.priority, ["high", "medium", "low"], t.priority)},
      assignee_id = ${assignee}, notes = ${str(b.notes, 2000)}, updated_at = now() WHERE id = ${id}`;
  }
  if (t.opportunity_id) await refreshNextFollowUp(sql, t.opportunity_id);
  return { ok: true };
});

export const DELETE = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [t] = await sql`SELECT * FROM tasks WHERE id = ${id}`;
  if (!t || !canTouch(user, crm, t, "assignee_id")) fail(403, "Not allowed.");
  await sql`UPDATE tasks SET deleted_at = now() WHERE id = ${id}`;
  if (t.opportunity_id) await refreshNextFollowUp(sql, t.opportunity_id);
  return { ok: true, undoable: true };
});
