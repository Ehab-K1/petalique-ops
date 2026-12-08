import { NextResponse } from "next/server";
import { route, fail, int, assertOwnerChange } from "@/lib/api";
import { canTouch, can } from "@/lib/permissions";
import { cleanAccount, cleanContact, cleanOpportunity, createOpportunity } from "@/lib/crm-records";
import { findDuplicates, matchCustomer } from "@/lib/crm";
import { logActivity } from "@/lib/activity";

/* Business accounts (B2B). Optional inline decision-maker + pipeline deal. */
export const POST = route(async ({ user, sql, crm, body: b }) => {
  const a = cleanAccount(b);
  assertOwnerChange(user, crm, user.id, a.owner_id, can);
  const c = b.contact?.name ? cleanContact({ ...b.contact, kind: "b2b" }, "b2b") : null;
  if (!b.force) {
    const dupes = await findDuplicates(sql, { company: a.name, website: a.website, email: c?.email, phone: c?.phone, name: c?.name });
    if (dupes.length) return NextResponse.json({ error: "Possible duplicate", duplicates: dupes }, { status: 409 });
  }
  const owner = a.owner_id || user.id;
  const [acct] = await sql`INSERT INTO accounts (name, industry, website, address, city, locations_count, phone, email,
      linkedin, instagram, existing_supplier, purchase_frequency, est_order_qty, est_monthly_budget, annual_potential,
      lead_source, owner_id, status, lead_score, notes, next_follow_up, created_by)
    VALUES (${a.name}, ${a.industry}, ${a.website}, ${a.address}, ${a.city}, ${a.locations_count}, ${a.phone}, ${a.email},
      ${a.linkedin}, ${a.instagram}, ${a.existing_supplier}, ${a.purchase_frequency}, ${a.est_order_qty},
      ${a.est_monthly_budget}, ${a.annual_potential}, ${a.lead_source}, ${owner}, ${a.status}, ${a.lead_score},
      ${a.notes}, ${a.next_follow_up}, ${user.id})
    RETURNING *`;
  let contactId = null;
  if (c) {
    const customerId = await matchCustomer(sql, c);
    const [ct] = await sql`INSERT INTO contacts (kind, account_id, customer_id, name, title, email, phone, linkedin, instagram,
        preferred_channel, is_decision_maker, is_primary, consent_type, consent_date, lead_source, owner_id, created_by)
      VALUES ('b2b', ${acct.id}, ${customerId}, ${c.name}, ${c.title}, ${c.email}, ${c.phone}, ${c.linkedin}, ${c.instagram},
        ${c.preferred_channel}, true, true, ${c.consent_type}, ${c.consent_date}, ${a.lead_source}, ${owner}, ${user.id})
      RETURNING id`;
    contactId = ct.id;
  }
  await logActivity(sql, user, "created", "account", acct.id, `added business prospect ${a.name}`);
  let opp = null;
  if (b.add_to_pipeline !== false) {
    const o = cleanOpportunity({
      ...(b.opportunity || {}), pipeline: "b2b",
      title: b.opportunity?.title || a.name,
      account_id: acct.id, contact_id: contactId, owner_id: owner,
      lead_source: a.lead_source,
      monthly_value: b.opportunity?.monthly_value ?? a.est_monthly_budget,
      value: b.opportunity?.value ?? (a.annual_potential || (a.est_monthly_budget ? a.est_monthly_budget * 12 : 0)),
      next_follow_up: a.next_follow_up,
    });
    opp = await createOpportunity(sql, user, o);
  }
  return { ok: true, id: acct.id, contact_id: contactId, opportunity_id: opp?.id || null };
});

export const PATCH = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [acct] = await sql`SELECT * FROM accounts WHERE id = ${id}`;
  if (!acct) fail(404, "Account not found.");
  if (!canTouch(user, crm, acct)) fail(403, "This account belongs to another team member.");

  if (b.restore) {
    await sql`UPDATE accounts SET deleted_at = NULL WHERE id = ${id}`;
    return { ok: true };
  }
  if (b.archive !== undefined) {
    await sql`UPDATE accounts SET archived_at = ${b.archive ? new Date().toISOString() : null}, updated_at = now() WHERE id = ${id}`;
    if (b.archive) {
      // archiving a prospect parks its open deals in Nurture rather than leaving ghosts on the board
      await sql`UPDATE opportunities SET stage = 'nurture', status = 'nurture', stage_changed_at = now()
        WHERE account_id = ${id} AND status = 'open' AND deleted_at IS NULL`;
    }
    await logActivity(sql, user, b.archive ? "archived" : "unarchived", "account", id, `${b.archive ? "archived" : "restored"} ${acct.name}`);
    return { ok: true };
  }
  if (b.owner_id !== undefined && !b.edit) {
    assertOwnerChange(user, crm, acct.owner_id, int(b.owner_id), can);
    await sql`UPDATE accounts SET owner_id = ${int(b.owner_id)}, updated_at = now() WHERE id = ${id}`;
    if (b.cascade) await sql`UPDATE opportunities SET owner_id = ${int(b.owner_id)} WHERE account_id = ${id} AND status = 'open'`;
    await logActivity(sql, user, "assigned", "account", id, `assigned ${acct.name}`);
    return { ok: true };
  }
  if (b.edit) {
    const a = cleanAccount({ ...acct, ...b });
    assertOwnerChange(user, crm, acct.owner_id, a.owner_id, can);
    await sql`UPDATE accounts SET name = ${a.name}, industry = ${a.industry}, website = ${a.website}, address = ${a.address},
      city = ${a.city}, locations_count = ${a.locations_count}, phone = ${a.phone}, email = ${a.email}, linkedin = ${a.linkedin},
      instagram = ${a.instagram}, existing_supplier = ${a.existing_supplier}, purchase_frequency = ${a.purchase_frequency},
      est_order_qty = ${a.est_order_qty}, est_monthly_budget = ${a.est_monthly_budget}, annual_potential = ${a.annual_potential},
      lead_source = ${a.lead_source}, owner_id = ${a.owner_id || acct.owner_id}, status = ${a.status}, lead_score = ${a.lead_score},
      notes = ${a.notes}, next_follow_up = ${a.next_follow_up}, updated_at = now()
      WHERE id = ${id}`;
    // keep the linked customer record's company name in step
    if (acct.customer_id && a.name !== acct.name) {
      await sql`UPDATE customers SET company = ${a.name} WHERE id = ${acct.customer_id}`;
    }
    await logActivity(sql, user, "updated", "account", id, `updated ${a.name}`);
    return { ok: true };
  }
  if (b.notes !== undefined) {
    await sql`UPDATE accounts SET notes = ${String(b.notes).slice(0, 4000)}, updated_at = now() WHERE id = ${id}`;
    return { ok: true };
  }
  return { ok: true };
});

export const DELETE = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [acct] = await sql`SELECT * FROM accounts WHERE id = ${id}`;
  if (!acct || !canTouch(user, crm, acct)) fail(403, "Not allowed.");
  await sql`UPDATE accounts SET deleted_at = now() WHERE id = ${id}`;
  await logActivity(sql, user, "deleted", "account", id, `moved ${acct.name} to trash`);
  return { ok: true, undoable: true };
});
