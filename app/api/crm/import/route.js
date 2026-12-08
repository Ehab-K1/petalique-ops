import { route, fail, num, int } from "@/lib/api";
import { can } from "@/lib/permissions";
import { normPhone } from "@/lib/sync";
import { logActivity } from "@/lib/activity";
import { todayISO, addBusinessDays } from "@/lib/dates";
import { CONSENT_TYPES } from "@/lib/crm-constants";

/*
 * CSV import (ZoomInfo / Apollo / spreadsheets) in two passes:
 *  preview → validates every row and flags duplicates (in the file and in the
 *            database) without writing anything;
 *  commit  → inserts the approved rows set-based (a few statements per chunk,
 *            not one round-trip per row), tagged with an import batch id.
 */

function toDate(v) {
  const s = String(v || "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? "invalid" : d.toISOString().slice(0, 10);
}
const money = (v) => {
  const s = String(v ?? "").replace(/[$,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return isNaN(n) ? "invalid" : n;
};
const emailOk = (e) => !e || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

function normalize(kind, r) {
  const o = { ...r };
  const errors = [];
  if (kind === "b2b") {
    if (!o.contact_name && (o.contact_first_name || o.contact_last_name)) o.contact_name = [o.contact_first_name, o.contact_last_name].filter(Boolean).join(" ");
    if (!String(o.name || "").trim()) errors.push("Missing company name");
    if (!emailOk(o.contact_email)) errors.push("Bad decision-maker email");
    if (!emailOk(o.email)) errors.push("Bad company email");
    for (const k of ["est_monthly_budget", "annual_potential"]) { o[k] = money(o[k]); if (o[k] === "invalid") { errors.push(`${k.replace(/_/g, " ")} is not a number`); o[k] = null; } }
    o.locations_count = int(o.locations_count);
    o.lead_score = o.lead_score === "" || o.lead_score == null ? null : Math.max(0, Math.min(100, int(o.lead_score) || 0));
    o.contact_email = String(o.contact_email || "").trim().toLowerCase();
  } else {
    if (!o.name && (o.first_name || o.last_name)) o.name = [o.first_name, o.last_name].filter(Boolean).join(" ");
    if (!String(o.name || "").trim()) errors.push("Missing name");
    if (!o.email && !o.phone && !o.instagram) errors.push("No way to reach them (email, phone or Instagram)");
    if (!emailOk(o.email)) errors.push("Bad email");
    o.budget = money(o.budget); if (o.budget === "invalid") { errors.push("Budget is not a number"); o.budget = null; }
    o.required_date = toDate(o.required_date); if (o.required_date === "invalid") { errors.push("Can't read the required date"); o.required_date = null; }
    const c = String(o.consent_type || "").toLowerCase();
    o.consent_type = CONSENT_TYPES.map(([k]) => k).includes(c) ? c : "none";
    o.fulfillment_pref = /pick/i.test(o.fulfillment_pref || "") ? "pickup" : /deliv/i.test(o.fulfillment_pref || "") ? "delivery" : "";
    o.email = String(o.email || "").trim().toLowerCase();
  }
  o.next_follow_up = toDate(o.next_follow_up); if (o.next_follow_up === "invalid") { errors.push("Can't read the follow-up date"); o.next_follow_up = null; }
  for (const k of Object.keys(o)) if (typeof o[k] === "string") o[k] = o[k].trim().slice(0, k === "notes" ? 2000 : 300);
  return { row: o, errors };
}

export const POST = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.import", crm)) fail(403, "You don't have permission to import.");
  const kind = b.kind === "b2c" ? "b2c" : "b2b";
  const input = Array.isArray(b.rows) ? b.rows.slice(0, 500) : [];
  if (!input.length) fail(400, "No rows to import.");
  const norm = input.map((r) => normalize(kind, r));

  if (b.mode === "preview") {
    // duplicate detection against the database, in bulk
    const emails = [...new Set(norm.map((n) => (kind === "b2b" ? n.row.contact_email : n.row.email)).filter(Boolean))];
    const phones = [...new Set(norm.map((n) => normPhone(kind === "b2b" ? n.row.contact_phone : n.row.phone)).filter((p) => p.length >= 7))];
    const companies = kind === "b2b" ? [...new Set(norm.map((n) => String(n.row.name || "").toLowerCase().trim()).filter(Boolean))] : [];
    const [cEmail, cPhone, accts, custs] = await Promise.all([
      sql`SELECT id, name, lower(email) AS k FROM contacts WHERE deleted_at IS NULL AND lower(email) = ANY(${emails}::text[])`,
      sql`SELECT id, name, regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') AS k FROM contacts
          WHERE deleted_at IS NULL AND regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') = ANY(${phones}::text[])`,
      sql`SELECT id, name, lower(trim(name)) AS k FROM accounts WHERE deleted_at IS NULL AND lower(trim(name)) = ANY(${companies}::text[])`,
      sql`SELECT id, name, lower(email) AS e, regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') AS p FROM customers
          WHERE deleted_at IS NULL AND (lower(email) = ANY(${emails}::text[]) OR regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') = ANY(${phones}::text[]))`,
    ]);
    const seen = new Map();
    const results = norm.map(({ row, errors }, i) => {
      const email = kind === "b2b" ? row.contact_email : row.email;
      const phone = normPhone(kind === "b2b" ? row.contact_phone : row.phone);
      const co = String(row.name || "").toLowerCase().trim();
      let dup = null;
      const a = kind === "b2b" && accts.find((x) => x.k === co);
      const ce = email && cEmail.find((x) => x.k === email);
      const cp = phone.length >= 7 && cPhone.find((x) => x.k === phone);
      if (a) dup = { type: "account", id: a.id, label: a.name, why: "company already in CRM" };
      else if (ce) dup = { type: "contact", id: ce.id, label: ce.name, why: "email already in CRM" };
      else if (cp) dup = { type: "contact", id: cp.id, label: cp.name, why: "phone already in CRM" };
      const fileKey = kind === "b2b" ? co : email || phone || String(row.name || "").toLowerCase();
      if (!dup && fileKey) {
        if (seen.has(fileKey)) dup = { type: "file", row: seen.get(fileKey) + 1, why: `repeats row ${seen.get(fileKey) + 1} of this file` };
        else seen.set(fileKey, i);
      }
      const cust = custs.find((x) => (email && x.e === email) || (phone.length >= 7 && x.p === phone));
      return { errors, duplicate: dup, existingCustomer: cust ? { id: cust.id, name: cust.name } : null };
    });
    return { results };
  }

  if (b.mode !== "commit") fail(400, "Unknown mode.");
  const batch = String(b.batch || `imp${Date.now()}`).replace(/[^a-z0-9]/gi, "").slice(0, 30);
  const owner = int(b.owner_id) || user.id;
  const source = String(b.lead_source || "").slice(0, 80);
  const addToPipe = b.add_to_pipeline !== false;
  const due = addBusinessDays(todayISO(), 1);
  const rows = norm
    .map((n, i) => ({ ...n.row, ref: Number(input[i]?.__ref ?? i), errors: n.errors }))
    .filter((r) => r.errors.length === 0 && input.find((x) => Number(x.__ref) === r.ref)?.__action !== "skip");
  const skipped = input.length - rows.length;
  if (!rows.length) return { ok: true, created: 0, skipped, batch };
  const tag = (r) => `${batch}:${r.ref}`;

  if (kind === "b2b") {
    const data = rows.map((r) => ({
      tag: tag(r), name: r.name, industry: r.industry || "", website: r.website || "", address: r.address || "", city: r.city || "",
      locations_count: r.locations_count, phone: r.phone || "", email: r.email || "", linkedin: r.linkedin || "",
      instagram: r.instagram || "", existing_supplier: r.existing_supplier || "", purchase_frequency: r.purchase_frequency || "",
      est_order_qty: r.est_order_qty || "", est_monthly_budget: r.est_monthly_budget, annual_potential: r.annual_potential,
      lead_source: r.lead_source || source, lead_score: r.lead_score, notes: r.notes || "", next_follow_up: r.next_follow_up,
      c_name: r.contact_name || "", c_title: r.contact_title || "", c_email: r.contact_email || "", c_phone: r.contact_phone || "",
      c_linkedin: r.contact_linkedin || "",
    }));
    const json = JSON.stringify(data);
    await sql`INSERT INTO accounts (name, industry, website, address, city, locations_count, phone, email, linkedin, instagram,
        existing_supplier, purchase_frequency, est_order_qty, est_monthly_budget, annual_potential, lead_source, owner_id,
        lead_score, notes, next_follow_up, import_batch, created_by)
      SELECT x.name, x.industry, x.website, x.address, x.city, x.locations_count, x.phone, x.email, x.linkedin, x.instagram,
        x.existing_supplier, x.purchase_frequency, x.est_order_qty, x.est_monthly_budget, x.annual_potential, x.lead_source, ${owner},
        x.lead_score, x.notes, x.next_follow_up::date, x.tag, ${user.id}
      FROM json_to_recordset(${json}::json) AS x(tag text, name text, industry text, website text, address text, city text,
        locations_count int, phone text, email text, linkedin text, instagram text, existing_supplier text, purchase_frequency text,
        est_order_qty text, est_monthly_budget numeric, annual_potential numeric, lead_source text, lead_score int, notes text,
        next_follow_up text)
      WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.import_batch = x.tag)`;
    await sql`INSERT INTO contacts (kind, account_id, name, title, email, phone, linkedin, is_decision_maker, is_primary,
        lead_source, owner_id, import_batch, created_by)
      SELECT 'b2b', a.id, x.c_name, x.c_title, x.c_email, x.c_phone, x.c_linkedin, true, true, a.lead_source, ${owner}, x.tag, ${user.id}
      FROM json_to_recordset(${json}::json) AS x(tag text, c_name text, c_title text, c_email text, c_phone text, c_linkedin text)
      JOIN accounts a ON a.import_batch = x.tag
      WHERE x.c_name <> '' AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.import_batch = x.tag)`;
    if (addToPipe) {
      await sql`INSERT INTO opportunities (pipeline, title, stage, status, account_id, contact_id, value, monthly_value, owner_id,
          lead_source, next_follow_up, next_action, created_by)
        SELECT 'b2b', a.name, 'new_prospect', 'open', a.id, c.id,
          COALESCE(a.annual_potential, a.est_monthly_budget * 12, 0), a.est_monthly_budget, ${owner}, a.lead_source,
          COALESCE(a.next_follow_up, ${due}::date), 'Make first call + send intro email', ${user.id}
        FROM accounts a LEFT JOIN contacts c ON c.import_batch = a.import_batch
        WHERE a.import_batch LIKE ${batch + ":%"}
          AND NOT EXISTS (SELECT 1 FROM opportunities o WHERE o.account_id = a.id)`;
    }
  } else {
    const data = rows.map((r) => ({
      tag: tag(r), name: r.name, email: r.email || "", phone: r.phone || "", instagram: r.instagram || "",
      preferred_channel: r.preferred_channel || "", occasion: r.occasion || "", requested_arrangement: r.requested_arrangement || "",
      preferred_colours: r.preferred_colours || "", budget: r.budget, required_date: r.required_date, fulfillment_pref: r.fulfillment_pref || "",
      lead_source: r.lead_source || source, consent_type: r.consent_type || "none", notes: r.notes || "", next_follow_up: r.next_follow_up,
    }));
    const json = JSON.stringify(data);
    await sql`INSERT INTO contacts (kind, customer_id, name, email, phone, instagram, preferred_channel, occasion, requested_arrangement,
        preferred_colours, budget, required_date, fulfillment_pref, lead_source, consent_type, consent_date, owner_id, notes,
        next_follow_up, import_batch, created_by)
      SELECT 'b2c',
        (SELECT cu.id FROM customers cu WHERE cu.deleted_at IS NULL AND (
            (x.email <> '' AND lower(cu.email) = lower(x.email))
            OR (length(regexp_replace(x.phone, '[^0-9]', '', 'g')) >= 7 AND regexp_replace(COALESCE(cu.phone,''), '[^0-9]', '', 'g') = regexp_replace(x.phone, '[^0-9]', '', 'g'))
          ) LIMIT 1),
        x.name, x.email, x.phone, x.instagram, x.preferred_channel, x.occasion, x.requested_arrangement, x.preferred_colours,
        x.budget, x.required_date::date, x.fulfillment_pref, x.lead_source, x.consent_type,
        CASE WHEN x.consent_type <> 'none' THEN ${todayISO()}::date END, ${owner}, x.notes, x.next_follow_up::date, x.tag, ${user.id}
      FROM json_to_recordset(${json}::json) AS x(tag text, name text, email text, phone text, instagram text, preferred_channel text,
        occasion text, requested_arrangement text, preferred_colours text, budget numeric, required_date text, fulfillment_pref text,
        lead_source text, consent_type text, notes text, next_follow_up text)
      WHERE NOT EXISTS (SELECT 1 FROM contacts c WHERE c.import_batch = x.tag)`;
    if (addToPipe) {
      await sql`INSERT INTO opportunities (pipeline, title, stage, status, contact_id, customer_id, value, owner_id, lead_source,
          occasion, product_requested, required_date, expected_close, next_follow_up, next_action, created_by)
        SELECT 'b2c', c.name || CASE WHEN c.occasion <> '' THEN ' — ' || c.occasion ELSE '' END, 'new_inquiry', 'open', c.id, c.customer_id,
          COALESCE(c.budget, 0), ${owner}, c.lead_source, c.occasion, c.requested_arrangement, c.required_date, c.required_date,
          COALESCE(c.next_follow_up, ${due}::date), 'Respond to inquiry', ${user.id}
        FROM contacts c WHERE c.import_batch LIKE ${batch + ":%"}
          AND NOT EXISTS (SELECT 1 FROM opportunities o WHERE o.contact_id = c.id)`;
    }
  }
  if (addToPipe) {
    // history + a first task for every imported deal, so none sits without a next step
    await sql`INSERT INTO stage_history (opportunity_id, pipeline, to_stage, user_id)
      SELECT o.id, o.pipeline, o.stage, ${user.id} FROM opportunities o
      LEFT JOIN accounts a ON a.id = o.account_id LEFT JOIN contacts c ON c.id = o.contact_id
      WHERE (a.import_batch LIKE ${batch + ":%"} OR (o.account_id IS NULL AND c.import_batch LIKE ${batch + ":%"}))
        AND NOT EXISTS (SELECT 1 FROM stage_history h WHERE h.opportunity_id = o.id)`;
    await sql`INSERT INTO tasks (title, type, due_date, assignee_id, opportunity_id, account_id, contact_id, customer_id, dedupe_key, created_by)
      SELECT o.next_action, CASE WHEN o.pipeline = 'b2b' THEN 'call' ELSE 'message' END, o.next_follow_up, o.owner_id,
        o.id, o.account_id, o.contact_id, o.customer_id, 'import-first:' || o.id, ${user.id}
      FROM opportunities o LEFT JOIN accounts a ON a.id = o.account_id LEFT JOIN contacts c ON c.id = o.contact_id
      WHERE (a.import_batch LIKE ${batch + ":%"} OR (o.account_id IS NULL AND c.import_batch LIKE ${batch + ":%"}))
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`;
  }
  const [{ n }] = kind === "b2b"
    ? await sql`SELECT COUNT(*)::int AS n FROM accounts WHERE import_batch LIKE ${batch + ":%"}`
    : await sql`SELECT COUNT(*)::int AS n FROM contacts WHERE import_batch LIKE ${batch + ":%"}`;
  await logActivity(sql, user, "imported", kind === "b2b" ? "account" : "contact", null, `imported ${rows.length} ${kind === "b2b" ? "business prospects" : "B2C leads"} (batch ${batch})`);
  return { ok: true, created: rows.length, totalInBatch: n, skipped, batch };
});
