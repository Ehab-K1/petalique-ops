import { NextResponse } from "next/server";
import { route, fail, int, assertOwnerChange } from "@/lib/api";
import { canTouch, can } from "@/lib/permissions";
import { cleanContact, cleanOpportunity, createOpportunity } from "@/lib/crm-records";
import { findDuplicates, matchCustomer, stopCadence } from "@/lib/crm";
import { logActivity } from "@/lib/activity";
import { todayISO } from "@/lib/dates";

/* People: B2C leads, and B2B decision-makers attached to an account. */
export const POST = route(async ({ user, sql, crm, body: b }) => {
  const c = cleanContact(b, b.account_id ? "b2b" : "b2c");
  assertOwnerChange(user, crm, user.id, c.owner_id, can);
  if (c.account_id) {
    const [acct] = await sql`SELECT * FROM accounts WHERE id = ${c.account_id} AND deleted_at IS NULL`;
    if (!acct || !canTouch(user, crm, acct)) fail(404, "Account not found.");
    c.kind = "b2b";
  }
  if (!b.force) {
    const dupes = await findDuplicates(sql, { name: c.name, email: c.email, phone: c.phone });
    const real = dupes.filter((d) => d.type !== "customer");
    if (real.length) return NextResponse.json({ error: "Possible duplicate", duplicates: dupes }, { status: 409 });
  }
  const customerId = await matchCustomer(sql, c); // a returning customer is linked, never duplicated
  const owner = c.owner_id || user.id;
  if (c.is_primary && c.account_id) await sql`UPDATE contacts SET is_primary = false WHERE account_id = ${c.account_id}`;
  const [ct] = await sql`INSERT INTO contacts (kind, account_id, customer_id, name, title, email, phone, linkedin, instagram,
      preferred_channel, is_decision_maker, is_primary, occasion, requested_arrangement, preferred_colours, budget,
      required_date, fulfillment_pref, consent_type, consent_date, consent_note, lead_source, owner_id, status,
      lead_score, notes, next_follow_up, created_by)
    VALUES (${c.kind}, ${c.account_id}, ${customerId}, ${c.name}, ${c.title}, ${c.email}, ${c.phone}, ${c.linkedin},
      ${c.instagram}, ${c.preferred_channel}, ${c.is_decision_maker}, ${c.is_primary}, ${c.occasion},
      ${c.requested_arrangement}, ${c.preferred_colours}, ${c.budget}, ${c.required_date}, ${c.fulfillment_pref},
      ${c.consent_type}, ${c.consent_date}, ${c.consent_note}, ${c.lead_source}, ${owner}, ${c.status},
      ${c.lead_score}, ${c.notes}, ${c.next_follow_up}, ${user.id})
    RETURNING *`;
  await logActivity(sql, user, "created", "contact", ct.id, `added ${c.kind === "b2b" ? "contact" : "lead"} ${c.name}`);
  let opp = null;
  if (c.kind === "b2c" && b.add_to_pipeline !== false) {
    const o = cleanOpportunity({
      ...(b.opportunity || {}), pipeline: "b2c",
      title: `${c.name}${c.occasion ? ` — ${c.occasion}` : ""}`,
      contact_id: ct.id, owner_id: owner, lead_source: c.lead_source, occasion: c.occasion,
      product_requested: c.requested_arrangement, required_date: c.required_date,
      expected_close: c.required_date, value: b.opportunity?.value ?? c.budget ?? 0,
      next_follow_up: c.next_follow_up,
    });
    opp = await createOpportunity(sql, user, o, { customerId });
  }
  return { ok: true, id: ct.id, customer_id: customerId, opportunity_id: opp?.id || null };
});

export const PATCH = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [ct] = await sql`SELECT * FROM contacts WHERE id = ${id}`;
  if (!ct) fail(404, "Contact not found.");
  if (!canTouch(user, crm, ct)) fail(403, "This lead belongs to another team member.");

  if (b.restore) { await sql`UPDATE contacts SET deleted_at = NULL WHERE id = ${id}`; return { ok: true }; }
  if (b.archive !== undefined) {
    await sql`UPDATE contacts SET archived_at = ${b.archive ? new Date().toISOString() : null}, updated_at = now() WHERE id = ${id}`;
    if (b.archive) {
      await sql`UPDATE opportunities SET stage = 'nurture', status = 'nurture', stage_changed_at = now()
        WHERE contact_id = ${id} AND account_id IS NULL AND status = 'open' AND deleted_at IS NULL`;
    }
    await logActivity(sql, user, b.archive ? "archived" : "unarchived", "contact", id, `${b.archive ? "archived" : "restored"} ${ct.name}`);
    return { ok: true };
  }
  if (b.opt_out) {
    // CASL: honour an unsubscribe immediately — stop every automated sequence
    await sql`UPDATE contacts SET consent_type = 'unsubscribed', consent_date = ${todayISO()}::date,
      consent_note = ${"Opted out " + todayISO()}, updated_at = now() WHERE id = ${id}`;
    if (ct.customer_id) await sql`UPDATE customers SET consent_type = 'unsubscribed', consent_date = ${todayISO()}::date WHERE id = ${ct.customer_id}`;
    const opps = await sql`SELECT id FROM opportunities WHERE contact_id = ${id}`;
    for (const o of opps) await stopCadence(sql, o.id, "cancelled", "Contact opted out");
    await logActivity(sql, user, "opt_out", "contact", id, `recorded opt-out for ${ct.name}`);
    return { ok: true };
  }
  if (b.owner_id !== undefined && !b.edit) {
    assertOwnerChange(user, crm, ct.owner_id, int(b.owner_id), can);
    await sql`UPDATE contacts SET owner_id = ${int(b.owner_id)}, updated_at = now() WHERE id = ${id}`;
    return { ok: true };
  }
  if (b.edit) {
    const c = cleanContact({ ...ct, ...b }, ct.kind);
    assertOwnerChange(user, crm, ct.owner_id, c.owner_id, can);
    if (c.is_primary && ct.account_id) await sql`UPDATE contacts SET is_primary = false WHERE account_id = ${ct.account_id} AND id <> ${id}`;
    await sql`UPDATE contacts SET name = ${c.name}, title = ${c.title}, email = ${c.email}, phone = ${c.phone},
      linkedin = ${c.linkedin}, instagram = ${c.instagram}, preferred_channel = ${c.preferred_channel},
      is_decision_maker = ${c.is_decision_maker}, is_primary = ${c.is_primary}, occasion = ${c.occasion},
      requested_arrangement = ${c.requested_arrangement}, preferred_colours = ${c.preferred_colours}, budget = ${c.budget},
      required_date = ${c.required_date}, fulfillment_pref = ${c.fulfillment_pref}, consent_type = ${c.consent_type},
      consent_date = ${c.consent_date}, consent_note = ${c.consent_note}, lead_source = ${c.lead_source},
      owner_id = ${c.owner_id || ct.owner_id}, status = ${c.status}, lead_score = ${c.lead_score}, notes = ${c.notes},
      next_follow_up = ${c.next_follow_up}, updated_at = now()
      WHERE id = ${id}`;
    if (!ct.customer_id) {
      const cid = await matchCustomer(sql, c);
      if (cid) await sql`UPDATE contacts SET customer_id = ${cid} WHERE id = ${id}`;
    }
    if (c.consent_type === "unsubscribed" && ct.consent_type !== "unsubscribed") {
      const opps = await sql`SELECT id FROM opportunities WHERE contact_id = ${id}`;
      for (const o of opps) await stopCadence(sql, o.id, "cancelled", "Contact opted out");
    }
    await logActivity(sql, user, "updated", "contact", id, `updated ${c.name}`);
    return { ok: true };
  }
  return { ok: true };
});

export const DELETE = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [ct] = await sql`SELECT * FROM contacts WHERE id = ${id}`;
  if (!ct || !canTouch(user, crm, ct)) fail(403, "Not allowed.");
  await sql`UPDATE contacts SET deleted_at = now() WHERE id = ${id}`;
  await logActivity(sql, user, "deleted", "contact", id, `moved ${ct.name} to trash`);
  return { ok: true, undoable: true };
});
