import { route, fail, int, str, dateOrNull, oneOf } from "@/lib/api";
import { canTouch } from "@/lib/permissions";
import { afterActivity, refreshNextFollowUp } from "@/lib/crm";
import { ACTIVITY_TYPES, OUTCOMES, ACTIVITY_LABEL } from "@/lib/crm-constants";
import { logActivity } from "@/lib/activity";
import { todayISO } from "@/lib/dates";

/*
 * Log a call / message / meeting. Optionally completes the task it came from
 * and schedules the next follow-up in the same request.
 */
export const POST = route(async ({ user, sql, crm, body: b }) => {
  const type = oneOf(b.type, ACTIVITY_TYPES.map(([k]) => k), "note");
  const outcome = oneOf(b.outcome, ["", ...OUTCOMES.map(([k]) => k)], "");
  let oppId = int(b.opportunity_id);
  let accountId = int(b.account_id);
  let contactId = int(b.contact_id);
  let customerId = int(b.customer_id);
  if (oppId) {
    const [o] = await sql`SELECT * FROM opportunities WHERE id = ${oppId}`;
    if (!o || !canTouch(user, crm, o)) fail(404, "Deal not found.");
    accountId = accountId || o.account_id; contactId = contactId || o.contact_id; customerId = customerId || o.customer_id;
  } else if (contactId) {
    const [c] = await sql`SELECT * FROM contacts WHERE id = ${contactId}`;
    if (!c || !canTouch(user, crm, c)) fail(404, "Contact not found.");
    accountId = accountId || c.account_id; customerId = customerId || c.customer_id;
    // attach to the person's single open deal automatically when there is exactly one
    const open = await sql`SELECT id FROM opportunities WHERE contact_id = ${contactId} AND status = 'open' AND deleted_at IS NULL`;
    if (open.length === 1) oppId = open[0].id;
  } else if (accountId) {
    const open = await sql`SELECT id FROM opportunities WHERE account_id = ${accountId} AND status = 'open' AND deleted_at IS NULL`;
    if (open.length === 1) oppId = open[0].id;
  }
  if (!oppId && !accountId && !contactId && !customerId) fail(400, "Pick who this was with.");

  const when = b.occurred_at && !isNaN(new Date(b.occurred_at).getTime()) ? new Date(b.occurred_at).toISOString() : new Date().toISOString();
  const channel = str(b.channel, 40) || (ACTIVITY_TYPES.find(([k]) => k === type)?.[2] || "");
  const [act] = await sql`INSERT INTO sales_activities (type, channel, outcome, occurred_at, owner_id, opportunity_id,
      account_id, contact_id, customer_id, subject, notes, next_action)
    VALUES (${type}, ${channel}, ${outcome}, ${when}, ${user.id}, ${oppId}, ${accountId}, ${contactId}, ${customerId},
      ${str(b.subject, 200)}, ${str(b.notes, 4000)}, ${str(b.next_action, 200)})
    RETURNING *`;

  if (contactId) await sql`UPDATE contacts SET status = CASE WHEN status = 'new' THEN 'contacted' ELSE status END, updated_at = now() WHERE id = ${contactId}`;

  // the task this activity came from is done
  if (b.task_id) {
    await sql`UPDATE tasks SET status = 'done', completed_at = now(), updated_at = now() WHERE id = ${int(b.task_id)} AND status <> 'done'`;
  }
  else if (oppId || contactId || accountId) {
    // No task picked? Tick off the matching task that was due — logging the call IS doing the call.
    const kinds = ["cold_call", "connected_call", "voicemail", "discovery_call", "follow_up"].includes(type) ? ["call"]
      : ["email", "proposal"].includes(type) ? ["email", "proposal_follow_up", "quote_follow_up"]
      : ["instagram", "linkedin", "whatsapp"].includes(type) ? ["message"]
      : type === "meeting" ? ["meeting"] : [];
    if (kinds.length) {
      await sql`UPDATE tasks SET status = 'done', completed_at = now(), updated_at = now()
        WHERE id = (SELECT id FROM tasks WHERE status = 'open' AND deleted_at IS NULL AND type = ANY(${kinds}::text[])
                      AND due_date <= ${todayISO()}::date + 1
                      AND ((${oppId}::int IS NOT NULL AND opportunity_id = ${oppId}::int)
                        OR (${oppId}::int IS NULL AND ${contactId}::int IS NOT NULL AND contact_id = ${contactId}::int)
                        OR (${oppId}::int IS NULL AND ${contactId}::int IS NULL AND account_id = ${accountId}::int))
                    ORDER BY due_date, id LIMIT 1)`;
    }
  }
  // schedule the next follow-up right away
  const followDate = dateOrNull(b.follow_up_date);
  if (followDate) {
    await sql`INSERT INTO tasks (title, type, due_date, due_time, priority, assignee_id, opportunity_id, account_id, contact_id, customer_id, created_by)
      VALUES (${str(b.next_action, 200) || "Follow up"}, ${oneOf(b.follow_up_type, ["call", "email", "message", "meeting", "quote_follow_up", "proposal_follow_up", "todo"], "call")},
        ${followDate}, ${str(b.follow_up_time, 10)}, 'medium', ${user.id}, ${oppId}, ${accountId}, ${contactId}, ${customerId}, ${user.id})`;
  }
  await afterActivity(sql, user, act, { pauseCadence: !!b.pause_cadence });
  if (oppId) await refreshNextFollowUp(sql, oppId);
  await logActivity(sql, user, "logged", "sales_activity", act.id,
    `logged ${ACTIVITY_LABEL[type] || type}${outcome ? ` — ${OUTCOMES.find(([k]) => k === outcome)?.[1]}` : ""}`,
    { opportunity_id: oppId, account_id: accountId, contact_id: contactId });
  return { ok: true, id: act.id, opportunity_id: oppId };
});

export const DELETE = route(async ({ user, sql, body: b }) => {
  const id = int(b.id);
  const [a] = await sql`SELECT * FROM sales_activities WHERE id = ${id}`;
  if (!a) fail(404, "Not found.");
  if (a.owner_id !== user.id && !["admin", "manager"].includes(user.role)) fail(403, "You can only remove your own activity.");
  await sql`UPDATE sales_activities SET deleted_at = now() WHERE id = ${id}`;
  return { ok: true };
});
