import { route, fail, int, str, withIdempotency, assertOwnerChange } from "@/lib/api";
import { canTouch, can } from "@/lib/permissions";
import { cleanOpportunity, createOpportunity } from "@/lib/crm-records";
import { changeStage, convertOpportunity, enrollInCadence, stopCadence, resumeCadence, refreshNextFollowUp } from "@/lib/crm";
import { matchCustomer } from "@/lib/crm";
import { logActivity } from "@/lib/activity";
import { stageLabel } from "@/lib/crm-constants";

export const POST = route(async ({ user, sql, crm, body: b }) => {
  const o = cleanOpportunity(b);
  assertOwnerChange(user, crm, user.id, o.owner_id, can);
  let customerId = int(b.customer_id);
  if (o.contact_id) {
    const [ct] = await sql`SELECT * FROM contacts WHERE id = ${o.contact_id} AND deleted_at IS NULL`;
    if (!ct || !canTouch(user, crm, ct)) fail(404, "Contact not found.");
    customerId = customerId || ct.customer_id || (await matchCustomer(sql, ct));
    if (!o.account_id && ct.account_id) o.account_id = ct.account_id;
    if (!o.title) o.title = `${ct.name}${o.occasion ? ` — ${o.occasion}` : ""}`;
  }
  if (o.account_id) {
    const [a] = await sql`SELECT * FROM accounts WHERE id = ${o.account_id} AND deleted_at IS NULL`;
    if (!a || !canTouch(user, crm, a)) fail(404, "Account not found.");
    if (!o.title) o.title = a.name;
    customerId = customerId || a.customer_id;
  }
  if (!o.account_id && !o.contact_id && !customerId) fail(400, "Pick the company or person this deal is with.");
  if (customerId && !o.title) {
    const [c] = await sql`SELECT name FROM customers WHERE id = ${customerId}`;
    o.title = c?.name || "New deal";
  }
  const opp = await createOpportunity(sql, user, o, { customerId });
  return { ok: true, id: opp.id };
});

export const PATCH = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [opp] = await sql`SELECT * FROM opportunities WHERE id = ${id}`;
  if (!opp) fail(404, "Deal not found.");
  if (!canTouch(user, crm, opp)) fail(403, "This deal belongs to another team member.");

  if (b.restore) { await sql`UPDATE opportunities SET deleted_at = NULL WHERE id = ${id}`; return { ok: true }; }

  if (b.convert) {
    return withIdempotency(sql, b.idempotency_key, "convert", () =>
      convertOpportunity(sql, user, id, { quoteId: int(b.quote_id), createInvoice: !!b.create_invoice, markWon: b.mark_won !== false }));
  }

  if (b.stage) {
    if (opp.deleted_at) fail(400, "This deal is in the trash.");
    if (b.stage === "closed_lost" && !str(b.lost_reason)) fail(400, "Pick a reason the deal was lost — it feeds the lost-deal report.");
    if (b.stage === "closed_won" && !opp.order_id && b.convert_on_win !== false) {
      // winning a deal books the work: create (or link) the order so ops sees it
      return withIdempotency(sql, b.idempotency_key, "convert", () =>
        convertOpportunity(sql, user, id, { quoteId: int(b.quote_id), createInvoice: !!b.create_invoice }));
    }
    const updated = await changeStage(sql, user, opp, b.stage, { lostReason: b.lost_reason });
    return { ok: true, stage: updated.stage, label: stageLabel(updated.pipeline, updated.stage) };
  }

  if (b.owner_id !== undefined && !b.edit) {
    const to = int(b.owner_id);
    assertOwnerChange(user, crm, opp.owner_id, to, can);
    await sql`UPDATE opportunities SET owner_id = ${to}, updated_at = now() WHERE id = ${id}`;
    // open follow-ups move with the deal
    await sql`UPDATE tasks SET assignee_id = ${to} WHERE opportunity_id = ${id} AND status IN ('open','paused')`;
    await logActivity(sql, user, "assigned", "opportunity", id, `reassigned “${opp.title}”`);
    return { ok: true };
  }

  if (b.cadence) {
    if (b.cadence === "start") {
      const enr = await enrollInCadence(sql, user, { templateId: int(b.template_id), opportunityId: id, startDate: b.start_date || null });
      return { ok: true, enrollment_id: enr.id };
    }
    if (b.cadence === "pause") { await stopCadence(sql, id, "paused", str(b.reason) || "Paused manually"); return { ok: true }; }
    if (b.cadence === "cancel") { await stopCadence(sql, id, "cancelled", str(b.reason) || "Cancelled manually"); return { ok: true }; }
    if (b.cadence === "resume") {
      const [e] = await sql`SELECT id FROM cadence_enrollments WHERE opportunity_id = ${id} AND status = 'paused' LIMIT 1`;
      if (!e) fail(400, "No paused cadence on this deal.");
      await resumeCadence(sql, user, e.id);
      return { ok: true };
    }
  }

  if (b.edit) {
    const o = cleanOpportunity({ ...opp, ...b }, opp);
    assertOwnerChange(user, crm, opp.owner_id, o.owner_id, can);
    await sql`UPDATE opportunities SET title = ${o.title || opp.title}, value = ${o.value}, monthly_value = ${o.monthly_value},
      owner_id = ${o.owner_id || opp.owner_id}, priority = ${o.priority}, lead_source = ${o.lead_source}, occasion = ${o.occasion},
      product_requested = ${o.product_requested}, required_date = ${o.required_date}, expected_close = ${o.expected_close},
      next_action = ${o.next_action}, notes = ${o.notes}, updated_at = now()
      WHERE id = ${id}`;
    if (o.next_follow_up && o.next_action) {
      // a stated next step always becomes a real, dated task
      const [open] = await sql`SELECT id FROM tasks WHERE opportunity_id = ${id} AND status = 'open' AND title = ${o.next_action} LIMIT 1`;
      if (open) await sql`UPDATE tasks SET due_date = ${o.next_follow_up} WHERE id = ${open.id}`;
      else await sql`INSERT INTO tasks (title, type, due_date, assignee_id, opportunity_id, account_id, contact_id, customer_id, created_by)
        VALUES (${o.next_action}, 'call', ${o.next_follow_up}, ${o.owner_id || opp.owner_id}, ${id}, ${opp.account_id}, ${opp.contact_id}, ${opp.customer_id}, ${user.id})`;
    }
    await refreshNextFollowUp(sql, id);
    await logActivity(sql, user, "updated", "opportunity", id, `updated deal “${o.title || opp.title}”`);
    return { ok: true };
  }
  return { ok: true };
});

export const DELETE = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [opp] = await sql`SELECT * FROM opportunities WHERE id = ${id}`;
  if (!opp || !canTouch(user, crm, opp)) fail(403, "Not allowed.");
  await sql`UPDATE opportunities SET deleted_at = now() WHERE id = ${id}`;
  await stopCadence(sql, id, "cancelled", "Deal deleted");
  await logActivity(sql, user, "deleted", "opportunity", id, `moved deal “${opp.title}” to trash`);
  return { ok: true, undoable: true };
});
