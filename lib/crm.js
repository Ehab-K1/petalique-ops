import crypto from "crypto";
import { invoiceTotals } from "./db";
import { findOrCreateCustomer, normPhone, syncOrderPayment } from "./sync";
import { logActivity } from "./activity";
import { fail } from "./api";
import { carryQuotePayments } from "./documents";
import {
  STAGES, stageIndex, stageLabel, opportunityStatus, CADENCE_STOP_STAGES, CLOSED_STAGES,
} from "./crm-constants";
import { cadenceDue, isoDate, todayISO, addDays, daysBetween } from "./dates";
import { syncRentalBookings } from "./capacity.js";

/*
 * The CRM engine. Every rule that keeps the pipeline, the orders module, the
 * invoices module and the task list in agreement lives here, so pages and
 * routes can't drift apart.
 */

/* ---------------------------------------------------------------- matching */

export function industryToCustomerType(industry = "") {
  const s = industry.toLowerCase();
  if (s.includes("planner")) return "planner";
  if (s.includes("venue") || s.includes("hotel") || s.includes("banquet")) return "venue";
  if (s.includes("retail") || s.includes("grocery") || s.includes("florist")) return "wholesale";
  return "corporate";
}

/* Existing customer for these details — never creates one. */
export async function matchCustomer(sql, { phone, email, name }) {
  const digits = normPhone(phone);
  if (digits.length >= 7) {
    const r = await sql`SELECT id FROM customers WHERE deleted_at IS NULL
      AND regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') = ${digits} LIMIT 1`;
    if (r[0]) return r[0].id;
  }
  const e = String(email || "").trim().toLowerCase();
  if (e) {
    const r = await sql`SELECT id FROM customers WHERE deleted_at IS NULL AND lower(trim(email)) = ${e} LIMIT 1`;
    if (r[0]) return r[0].id;
  }
  return null;
}

/* Duplicate detection across accounts, contacts and customers. */
export async function findDuplicates(sql, { name, company, email, phone, website }) {
  const digits = normPhone(phone);
  const e = String(email || "").trim().toLowerCase();
  const co = String(company || "").trim().toLowerCase();
  const nm = String(name || "").trim().toLowerCase();
  const web = String(website || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  const out = [];
  if (digits.length >= 7 || e || nm) {
    const contacts = await sql`SELECT id, name, email, phone, account_id FROM contacts
      WHERE deleted_at IS NULL AND (
        (${digits.length >= 7} AND regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') = ${digits})
        OR (${e !== ""} AND lower(email) = ${e})
        OR (${nm !== "" && co === ""} AND lower(trim(name)) = ${nm})
      ) LIMIT 5`;
    for (const c of contacts) out.push({ type: "contact", id: c.id, label: c.name, why: matchWhy(c, digits, e) });
    const customers = await sql`SELECT id, name, email, phone FROM customers
      WHERE deleted_at IS NULL AND (
        (${digits.length >= 7} AND regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') = ${digits})
        OR (${e !== ""} AND lower(email) = ${e})
      ) LIMIT 5`;
    for (const c of customers) out.push({ type: "customer", id: c.id, label: c.name, why: matchWhy(c, digits, e) });
  }
  if (co || web) {
    const accts = await sql`SELECT id, name, website FROM accounts
      WHERE deleted_at IS NULL AND (
        (${co !== ""} AND lower(trim(name)) = ${co})
        OR (${web !== ""} AND lower(regexp_replace(regexp_replace(website, '^https?://', ''), '^www\\.', '')) LIKE ${web + "%"})
      ) LIMIT 5`;
    for (const a of accts) out.push({ type: "account", id: a.id, label: a.name, why: "same company" });
  }
  return out;
}
function matchWhy(r, digits, e) {
  if (digits.length >= 7 && normPhone(r.phone) === digits) return "same phone";
  if (e && String(r.email || "").toLowerCase() === e) return "same email";
  return "same name";
}

/* --------------------------------------------------------------- stages */

/*
 * Single entry point for every stage move — board drag, menu, automation.
 * Records history, keeps status/won/lost dates right, stops cadences that no
 * longer make sense and keeps the linked order in step.
 */
export async function changeStage(sql, user, oppOrId, toStage, opts = {}) {
  const opp = typeof oppOrId === "object" ? oppOrId
    : (await sql`SELECT * FROM opportunities WHERE id = ${oppOrId} AND deleted_at IS NULL`)[0];
  if (!opp) fail(404, "Opportunity not found.");
  if (stageIndex(opp.pipeline, toStage) < 0) fail(400, "Unknown stage.");
  if (opp.stage === toStage) return opp;

  const status = opportunityStatus(toStage);
  const lostReason = toStage === "closed_lost" ? String(opts.lostReason || opp.lost_reason || "").slice(0, 200) : opp.lost_reason;
  const [updated] = await sql`UPDATE opportunities SET
      stage = ${toStage}, status = ${status},
      won_at = CASE WHEN ${toStage} = 'closed_won' THEN COALESCE(won_at, now()) ELSE NULL END,
      lost_at = CASE WHEN ${toStage} = 'closed_lost' THEN now() ELSE NULL END,
      lost_reason = ${lostReason || ""},
      stage_changed_at = now(), updated_at = now()
    WHERE id = ${opp.id} RETURNING *`;
  await sql`INSERT INTO stage_history (opportunity_id, pipeline, from_stage, to_stage, user_id, seconds_in_prev)
    VALUES (${opp.id}, ${opp.pipeline}, ${opp.stage}, ${toStage}, ${user?.id || null},
            ${Math.max(0, Math.round((Date.now() - new Date(opp.stage_changed_at || opp.created_at).getTime()) / 1000))})`;
  await logActivity(sql, user, "stage", "opportunity", opp.id,
    `moved ${opp.title || `deal #${opp.id}`} to ${stageLabel(opp.pipeline, toStage)}${toStage === "closed_lost" && lostReason ? ` (${lostReason})` : ""}`,
    { from: opp.stage, to: toStage, pipeline: opp.pipeline });

  if (toStage === "closed_won") {
    if (opp.contact_id) await sql`UPDATE contacts SET status = 'customer', updated_at = now() WHERE id = ${opp.contact_id}`;
    if (opp.account_id) await sql`UPDATE accounts SET status = 'customer', updated_at = now() WHERE id = ${opp.account_id}`;
    // the person who won the customer looks after them (occasion reminders, retention tasks)
    if (updated.customer_id && updated.owner_id) {
      await sql`UPDATE customers SET owner_id = COALESCE(owner_id, ${updated.owner_id}) WHERE id = ${updated.customer_id}`;
    }
  }

  // Cadences: stop when the conversation has moved on, cancel when the deal is closed.
  if (CLOSED_STAGES.includes(toStage)) {
    await stopCadence(sql, opp.id, "cancelled", toStage === "closed_won" ? "Deal won" : "Deal lost");
    // follow-ups for a closed deal are noise — clear them
    await sql`UPDATE tasks SET status = 'cancelled', updated_at = now()
      WHERE opportunity_id = ${opp.id} AND status IN ('open','paused')
        AND type IN ('call','email','message','quote_follow_up','proposal_follow_up')`;
  } else if ((CADENCE_STOP_STAGES[opp.pipeline] || []).includes(toStage)) {
    await stopCadence(sql, opp.id, "paused", `Reached ${stageLabel(opp.pipeline, toStage)}`);
  }

  // Keep a linked order in step (B2C inquiries arrive as orders from the web form).
  if (!opts.fromOrder && updated.order_id) {
    const [o] = await sql`SELECT id, status FROM orders WHERE id = ${updated.order_id} AND deleted_at IS NULL`;
    if (o) {
      if (["order_confirmed", "closed_won"].includes(toStage) && o.status === "pending") {
        await sql`UPDATE orders SET status = 'confirmed', updated_at = now() WHERE id = ${o.id}`;
        await logActivity(sql, user, "status", "order", o.id, `confirmed order #${o.id} from the sales pipeline`);
      }
      if (toStage === "closed_lost" && o.status === "pending") {
        await sql`UPDATE orders SET status = 'cancelled', updated_at = now() WHERE id = ${o.id}`;
        await sql`UPDATE inventory_batches SET status = 'available', assigned_order_id = NULL WHERE assigned_order_id = ${o.id} AND status = 'reserved'`;
        await logActivity(sql, user, "status", "order", o.id, `cancelled inquiry #${o.id} — deal marked lost`);
      }
    }
  }
  return updated;
}

/*
 * Order → pipeline. Called whenever an order's status or payments change, so
 * a deal on the board always reflects what actually happened to the order.
 */
export async function syncOppFromOrder(sql, user, orderId) {
  if (!orderId) return;
  const [o] = await sql`SELECT id, status, payment_status, total, deleted_at FROM orders WHERE id = ${orderId}`;
  if (!o) return;
  const opps = await sql`SELECT * FROM opportunities
    WHERE order_id = ${orderId} AND deleted_at IS NULL AND status IN ('open','nurture')`;
  for (const opp of opps) {
    let target = null;
    if (["delivered", "picked_up"].includes(o.status)) {
      if (opp.pipeline === "b2c" || opp.stage === "trial_po") target = "closed_won";
    } else if (o.status === "cancelled") {
      target = "closed_lost";
    } else if (opp.pipeline === "b2c" && (o.status !== "pending" || ["deposit", "paid"].includes(o.payment_status))) {
      if (stageIndex("b2c", opp.stage) < stageIndex("b2c", "order_confirmed") || opp.stage === "nurture") target = "order_confirmed";
    }
    if (Number(o.total) > 0 && Number(opp.value) !== Number(o.total)) {
      await sql`UPDATE opportunities SET value = ${Number(o.total)}, updated_at = now() WHERE id = ${opp.id}`;
    }
    if (target && target !== opp.stage) {
      await changeStage(sql, user, opp, target, { fromOrder: true, lostReason: "Order cancelled" });
    }
  }
}

/* ------------------------------------------------------------- cadences */

export async function enrollInCadence(sql, user, { templateId, opportunityId, startDate, ownerId }) {
  const [tpl] = await sql`SELECT * FROM cadence_templates WHERE id = ${templateId} AND deleted_at IS NULL`;
  if (!tpl) fail(404, "Cadence not found.");
  const [opp] = await sql`SELECT id, title, owner_id, contact_id, account_id, customer_id, status FROM opportunities WHERE id = ${opportunityId} AND deleted_at IS NULL`;
  if (!opp) fail(404, "Opportunity not found.");
  if (opp.status === "won" || opp.status === "lost") fail(400, "This deal is closed — reopen it before starting a cadence.");
  if (opp.contact_id) {
    const [c] = await sql`SELECT consent_type FROM contacts WHERE id = ${opp.contact_id}`;
    if (c?.consent_type === "unsubscribed") fail(400, "This contact has opted out of outreach.");
  }
  const start = startDate || todayISO();
  let enr;
  try {
    [enr] = await sql`INSERT INTO cadence_enrollments (template_id, opportunity_id, contact_id, owner_id, start_date, created_by)
      VALUES (${tpl.id}, ${opp.id}, ${opp.contact_id}, ${ownerId || opp.owner_id || user?.id || null}, ${start}, ${user?.id || null})
      RETURNING *`;
  } catch (err) {
    if (err?.code === "23505") fail(409, "This deal already has a cadence running.");
    throw err;
  }
  const steps = Array.isArray(tpl.steps) ? tpl.steps : [];
  const rows = steps.map((s, i) => ({
    title: String(s.title || `Step ${i + 1}`).slice(0, 200),
    type: s.type || "todo",
    due_date: cadenceDue(start, s.day, tpl.business_days),
    step_index: i,
    dedupe_key: `cad:${enr.id}:${i}`,
  }));
  if (rows.length) {
    // one statement, idempotent on dedupe_key
    await sql`INSERT INTO tasks (title, type, due_date, priority, status, assignee_id, opportunity_id,
                                 account_id, contact_id, customer_id, enrollment_id, step_index, dedupe_key, created_by)
      SELECT x.title, x.type, x.due_date::date, 'medium', 'open', ${enr.owner_id}, ${opp.id},
             ${opp.account_id}, ${opp.contact_id}, ${opp.customer_id}, ${enr.id}, x.step_index, x.dedupe_key, ${user?.id || null}
      FROM json_to_recordset(${JSON.stringify(rows)}::json)
        AS x(title text, type text, due_date text, step_index int, dedupe_key text)
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`;
  }
  await refreshNextFollowUp(sql, opp.id);
  await logActivity(sql, user, "cadence", "opportunity", opp.id, `started cadence “${tpl.name}” on ${opp.title || `deal #${opp.id}`}`);
  return enr;
}

/* status: 'paused' (resumable) or 'cancelled'/'completed' (final). */
export async function stopCadence(sql, opportunityId, status, reason) {
  const live = await sql`SELECT id, status FROM cadence_enrollments
    WHERE opportunity_id = ${opportunityId} AND status IN ('active','paused')`;
  for (const e of live) {
    if (status === "paused" && e.status === "paused") continue;
    await sql`UPDATE cadence_enrollments SET status = ${status}, reason = ${reason || ""},
      paused_at = CASE WHEN ${status} = 'paused' THEN now() ELSE paused_at END, updated_at = now()
      WHERE id = ${e.id}`;
    await sql`UPDATE tasks SET status = ${status === "paused" ? "paused" : "cancelled"}, updated_at = now()
      WHERE enrollment_id = ${e.id} AND status = 'open'`;
  }
  if (live.length) await refreshNextFollowUp(sql, opportunityId);
  return live.length;
}

export async function resumeCadence(sql, user, enrollmentId) {
  const [e] = await sql`SELECT * FROM cadence_enrollments WHERE id = ${enrollmentId}`;
  if (!e || e.status !== "paused") fail(400, "Only a paused cadence can be resumed.");
  const shift = e.paused_at ? Math.max(0, daysBetween(isoDate(new Date(e.paused_at)), todayISO())) : 0;
  await sql`UPDATE cadence_enrollments SET status = 'active', reason = '', paused_at = NULL, updated_at = now() WHERE id = ${e.id}`;
  // push the remaining steps out by however long the cadence sat paused
  await sql`UPDATE tasks SET status = 'open', due_date = GREATEST(due_date + ${shift}::int, ${todayISO()}::date), updated_at = now()
    WHERE enrollment_id = ${e.id} AND status = 'paused'`;
  await refreshNextFollowUp(sql, e.opportunity_id);
  await logActivity(sql, user, "cadence", "opportunity", e.opportunity_id, `resumed cadence`);
}

/* Next follow-up on a deal = its earliest open task. */
export async function refreshNextFollowUp(sql, opportunityId) {
  if (!opportunityId) return;
  await sql`UPDATE opportunities o SET
      next_follow_up = t.due_date,
      next_action = COALESCE(t.title, o.next_action)
    FROM (SELECT MIN(due_date) AS due_date,
                 (array_agg(title ORDER BY due_date, id))[1] AS title
          FROM tasks WHERE opportunity_id = ${opportunityId} AND status = 'open' AND deleted_at IS NULL) t
    WHERE o.id = ${opportunityId}`;
}

/* --------------------------------------------------------- web form leads */

/*
 * A public order-form submission becomes a B2C lead + opportunity linked to
 * the very order it created. Unique index on source_order_id makes this safe
 * to call more than once for the same order.
 */
export async function leadFromWebOrder(sql, crm, orderId, form) {
  const [o] = await sql`SELECT * FROM orders WHERE id = ${orderId}`;
  if (!o) return null;
  const digits = normPhone(o.phone);
  const email = String(o.email || "").trim().toLowerCase();
  let contact = null;
  if (digits.length >= 7) {
    [contact] = await sql`SELECT * FROM contacts WHERE deleted_at IS NULL
      AND regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') = ${digits} LIMIT 1`;
  }
  if (!contact && email) {
    [contact] = await sql`SELECT * FROM contacts WHERE deleted_at IS NULL AND lower(email) = ${email} LIMIT 1`;
  }
  const budget = Number(String(form?.budget || "").replace(/[^0-9.]/g, "")) || null;
  const today = todayISO();
  if (!contact) {
    [contact] = await sql`INSERT INTO contacts (kind, customer_id, name, email, phone, preferred_channel,
        occasion, requested_arrangement, budget, required_date, fulfillment_pref,
        consent_type, consent_date, consent_note, lead_source, status)
      VALUES ('b2c', ${o.customer_id}, ${o.customer_name}, ${email}, ${o.phone || ""},
        ${String(o.preferred_contact || "").slice(0, 40)}, ${o.occasion || ""},
        ${String(o.product_types || o.items_desc || "").slice(0, 300)}, ${budget},
        ${isoDate(o.delivery_date) || null}, ${o.fulfillment_type || ""},
        ${o.marketing_optin ? "express" : "implied"}, ${today},
        ${o.marketing_optin ? "Ticked marketing opt-in on the web order form" : "Implied — submitted an inquiry"},
        'Website order form', 'new')
      RETURNING *`;
  } else {
    await sql`UPDATE contacts SET
        customer_id = COALESCE(customer_id, ${o.customer_id}),
        occasion = ${o.occasion || contact.occasion || ""},
        required_date = ${isoDate(o.delivery_date) || null},
        consent_type = CASE WHEN ${!!o.marketing_optin} THEN 'express'
                            WHEN consent_type IN ('none') THEN 'implied' ELSE consent_type END,
        consent_date = CASE WHEN consent_type = 'unsubscribed' THEN consent_date ELSE ${today}::date END,
        updated_at = now()
      WHERE id = ${contact.id}`;
  }
  // mirror consent onto the customer record (CASL: an opt-in is express; an inquiry is implied)
  if (o.customer_id) {
    await sql`UPDATE customers SET
        consent_type = CASE WHEN ${!!o.marketing_optin} THEN 'express'
                            WHEN COALESCE(consent_type,'none') = 'none' THEN 'implied' ELSE consent_type END,
        consent_date = CASE WHEN COALESCE(consent_type,'none') = 'unsubscribed' THEN consent_date ELSE ${today}::date END,
        preferred_channel = CASE WHEN COALESCE(preferred_channel,'') = '' THEN ${String(o.preferred_contact || "").toLowerCase().includes("whatsapp") ? "whatsapp" : String(o.preferred_contact || "").toLowerCase().includes("email") ? "email" : String(o.preferred_contact || "").toLowerCase().includes("insta") ? "instagram" : String(o.preferred_contact || "").toLowerCase().includes("call") || String(o.preferred_contact || "").toLowerCase().includes("phone") ? "phone" : ""} ELSE preferred_channel END
      WHERE id = ${o.customer_id} AND COALESCE(consent_type,'none') <> 'unsubscribed'`;
  }
  const title = `${o.customer_name} — ${o.occasion || String(o.product_types || "Inquiry").split(",")[0]}`.slice(0, 160);
  const owner = Number(crm?.webform_owner_id) || null;
  if (owner && !contact.owner_id) await sql`UPDATE contacts SET owner_id = ${owner} WHERE id = ${contact.id} AND owner_id IS NULL`;
  const rows = await sql`INSERT INTO opportunities (pipeline, title, stage, status, contact_id, customer_id, value,
        priority, lead_source, occasion, product_requested, required_date, expected_close, order_id, source_order_id, next_action, owner_id)
      VALUES ('b2c', ${title}, 'new_inquiry', 'open', ${contact.id}, ${o.customer_id}, ${budget || 0},
        ${daysBetween(today, isoDate(o.delivery_date) || today) <= 7 ? "hot" : "medium"},
        'Website order form', ${o.occasion || ""}, ${String(o.product_types || "").slice(0, 300)},
        ${isoDate(o.delivery_date) || null}, ${isoDate(o.delivery_date) || null}, ${o.id}, ${o.id}, 'Respond to inquiry', ${owner})
      ON CONFLICT (source_order_id) WHERE source_order_id IS NOT NULL DO NOTHING
      RETURNING *`;
  const opp = rows[0];
  if (!opp) return null; // already processed
  await sql`UPDATE orders SET opportunity_id = ${opp.id} WHERE id = ${o.id}`;
  await logActivity(sql, null, "created", "opportunity", opp.id, `web inquiry became a B2C lead — ${o.customer_name}`);
  if (crm?.auto_enroll_webform) {
    const [tpl] = await sql`SELECT id FROM cadence_templates
      WHERE pipeline = 'b2c' AND active AND deleted_at IS NULL ORDER BY is_default DESC, id ASC LIMIT 1`;
    if (tpl) {
      try { await enrollInCadence(sql, null, { templateId: tpl.id, opportunityId: opp.id, ownerId: owner }); } catch (e) { console.warn("auto-enrol skipped", e.message); }
    }
  }
  return opp;
}

/* ------------------------------------------------------------ conversion */

export async function nextDocNumber(sql, kind) {
  const prefix = kind === "quote" ? "QUO" : "INV";
  const year = new Date().getFullYear();
  const [r] = await sql`SELECT COALESCE(MAX(substring(number from '([0-9]+)$')::int), 0) AS m
    FROM invoices WHERE kind = ${kind} AND number LIKE ${`${prefix}-${year}-%`}`;
  const n = Math.max(Number(r.m) || 0, 0) + 1;
  return `${prefix}-${year}-${String(n).padStart(3, "0")}`;
}

/* Create an invoice for an order unless one already exists — safe to call twice. */
export async function ensureInvoiceForOrder(sql, user, orderId, { fromQuoteId = null, opportunityId = null, poId = null, dueDays = 0 } = {}) {
  const [existing] = await sql`SELECT id, number, token FROM invoices
    WHERE order_id = ${orderId} AND kind = 'invoice' AND deleted_at IS NULL ORDER BY id LIMIT 1`;
  if (existing) return { ...existing, existed: true };
  const [o] = await sql`SELECT * FROM orders WHERE id = ${orderId}`;
  if (!o) fail(404, "Order not found.");
  let items; let tax = 13; let discount = 0; let eventDate = ""; let deposit = 0; let notes = "";
  if (fromQuoteId) {
    const [q] = await sql`SELECT * FROM invoices WHERE id = ${fromQuoteId}`;
    if (q) {
      items = q.items; tax = q.tax_rate; discount = q.discount; eventDate = q.event_date || "";
      deposit = q.deposit_pct || 0; notes = q.notes || "";
    }
  }
  if (!items) {
    // same convention as "Create invoice" on an order: the order total is the
    // amount owed, so the invoice carries it as one line with no extra tax
    tax = 0;
    const name = (o.product_types || o.items_desc || "Floral arrangement").slice(0, 160);
    items = [{ section: "", name, detail: o.items_desc !== name ? String(o.items_desc || "").slice(0, 400) : "", qty: 1, price: Number(o.total) || 0 }];
  }
  const number = await nextDocNumber(sql, "invoice");
  const token = crypto.randomBytes(16).toString("hex");
  const due = dueDays > 0 ? addDays(todayISO(), dueDays) : (isoDate(o.delivery_date) || null);
  // INSERT ... WHERE NOT EXISTS closes the race between two concurrent callers
  const rows = await sql`INSERT INTO invoices (number, kind, status, customer_id, customer_name, customer_email,
        customer_phone, customer_address, order_id, items, tax_rate, discount, issue_date, due_date,
        event_date, deposit_pct, notes, token, opportunity_id, po_id)
      SELECT ${number}, 'invoice', 'draft', ${o.customer_id}, ${o.customer_name}, ${o.email || ""},
        ${o.phone || ""}, ${o.address || ""}, ${o.id}, ${JSON.stringify(items)}, ${tax}, ${discount},
        ${todayISO()}, ${due}, ${eventDate}, ${deposit}, ${notes}, ${token}, ${opportunityId}, ${poId}
      WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE order_id = ${o.id} AND kind = 'invoice' AND deleted_at IS NULL)
      RETURNING id, number, token`;
  if (!rows[0]) {
    const [again] = await sql`SELECT id, number, token FROM invoices WHERE order_id = ${orderId} AND kind = 'invoice' AND deleted_at IS NULL ORDER BY id LIMIT 1`;
    return { ...again, existed: true };
  }
  await logActivity(sql, user, "created", "invoice", rows[0].id, `created ${number} for order #${o.id}`, { order_id: o.id });
  await carryQuotePayments(sql, rows[0].id, fromQuoteId);
  await syncOrderPayment(sql, o.id);
  return rows[0];
}

/*
 * Quote accepted / deal won → customer + order (+ invoice), all linked.
 * Idempotent: a deal can only ever produce one order. The claim on
 * conversion_lock stops two simultaneous requests; order_id stops repeats.
 */
export async function convertOpportunity(sql, user, oppId, { quoteId = null, createInvoice = false, markWon = true } = {}) {
  let [opp] = await sql`SELECT * FROM opportunities WHERE id = ${oppId} AND deleted_at IS NULL`;
  if (!opp) fail(404, "Opportunity not found.");
  quoteId = quoteId || opp.quote_id || null;

  let orderId = opp.order_id;
  let created = false;
  if (!orderId) {
    const claim = await sql`UPDATE opportunities SET conversion_lock = now()
      WHERE id = ${oppId} AND order_id IS NULL
        AND (conversion_lock IS NULL OR conversion_lock < now() - interval '2 minutes')
      RETURNING *`;
    if (!claim[0]) {
      [opp] = await sql`SELECT * FROM opportunities WHERE id = ${oppId}`;
      if (opp.order_id) orderId = opp.order_id;
      else fail(409, "This deal is being converted right now.");
    } else {
      opp = claim[0];
      try {
        orderId = await createOrderForOpportunity(sql, user, opp, quoteId);
        created = true;
      } finally {
        await sql`UPDATE opportunities SET conversion_lock = NULL WHERE id = ${oppId}`;
      }
    }
  }

  // link the quote (if any) to the order and mark it accepted
  if (quoteId) {
    await sql`UPDATE invoices SET order_id = COALESCE(order_id, ${orderId}), opportunity_id = ${oppId},
        status = CASE WHEN status IN ('draft','sent','signed','declined','expired') THEN 'accepted' ELSE status END
      WHERE id = ${quoteId} AND kind = 'quote'`;
    await syncRentalBookings(sql, quoteId); // its rented pieces are booked now
  }
  let invoice = null;
  if (createInvoice) invoice = await ensureInvoiceForOrder(sql, user, orderId, { fromQuoteId: quoteId, opportunityId: oppId });

  [opp] = await sql`SELECT * FROM opportunities WHERE id = ${oppId}`;
  if (markWon && opp.stage !== "closed_won") await changeStage(sql, user, opp, "closed_won", { fromOrder: true });
  await refreshCustomerCategory(sql, opp.customer_id);
  return { ok: true, orderId, created, invoiceId: invoice?.id || null, invoiceNumber: invoice?.number || null };
}

async function createOrderForOpportunity(sql, user, opp, quoteId) {
  const [contact] = opp.contact_id ? await sql`SELECT * FROM contacts WHERE id = ${opp.contact_id}` : [null];
  const [account] = opp.account_id ? await sql`SELECT * FROM accounts WHERE id = ${opp.account_id}` : [null];
  let customerId = opp.customer_id || contact?.customer_id || account?.customer_id || null;
  if (!customerId) {
    customerId = await findOrCreateCustomer(sql, {
      name: contact?.name || account?.name || opp.title,
      phone: contact?.phone || account?.phone,
      email: contact?.email || account?.email,
      type: opp.pipeline === "b2b" ? industryToCustomerType(account?.industry) : "retail",
      company: account?.name || "",
    });
  }
  const [cust] = await sql`SELECT * FROM customers WHERE id = ${customerId}`;

  let itemsDesc = opp.product_requested || opp.title || "Floral order";
  let total = Number(opp.value) || 0;
  let address = account?.address || "";
  if (quoteId) {
    const [q] = await sql`SELECT * FROM invoices WHERE id = ${quoteId}`;
    if (q) {
      const items = Array.isArray(q.items) ? q.items : [];
      itemsDesc = items.map((it) => `${it.qty}× ${it.name ?? it.desc ?? ""}`).join(", ").slice(0, 500) || itemsDesc;
      total = invoiceTotals(q).total;
      address = q.customer_address || address;
    }
  }
  const date = isoDate(opp.required_date) || isoDate(opp.expected_close) || todayISO();
  const notes = `From ${opp.pipeline.toUpperCase()} deal #${opp.id}${quoteId ? ` · quote #${quoteId}` : ""}`;
  // One statement: create the order and link the deal + people to it atomically.
  const [row] = await sql`WITH new_order AS (
      INSERT INTO orders (customer_id, customer_name, phone, email, order_type, items_desc, delivery_date,
                          address, payment_status, total, notes, fulfillment_type, assigned_user_id,
                          occasion, source, status, opportunity_id)
      VALUES (${customerId}, ${cust?.name || contact?.name || account?.name || "Customer"},
              ${cust?.phone || contact?.phone || ""}, ${cust?.email || contact?.email || ""},
              ${opp.pipeline === "b2b" ? "wholesale" : "retail"}, ${itemsDesc}, ${date},
              ${address}, 'unpaid', ${total}, ${notes}, ${address ? "delivery" : "pickup"},
              ${opp.owner_id}, ${opp.occasion || ""}, 'crm', 'confirmed', ${opp.id})
      RETURNING id
    ), link_opp AS (
      UPDATE opportunities SET order_id = (SELECT id FROM new_order), customer_id = ${customerId}, updated_at = now()
      WHERE id = ${opp.id} RETURNING id
    ), link_contact AS (
      UPDATE contacts SET customer_id = ${customerId}, status = 'customer', updated_at = now()
      WHERE id = ${opp.contact_id || 0} AND customer_id IS NULL RETURNING id
    ), link_account AS (
      UPDATE accounts SET customer_id = COALESCE(customer_id, ${customerId}), status = 'customer', updated_at = now()
      WHERE id = ${opp.account_id || 0} RETURNING id
    )
    SELECT id FROM new_order`;
  await syncOrderPayment(sql, row.id);
  await logActivity(sql, user, "converted", "order", row.id, `created order #${row.id} from deal “${opp.title}”`, { opportunity_id: opp.id });
  return row.id;
}

/* ------------------------------------------------------------- customers */

/* Auto category unless someone set it by hand to a B2B segment. */
export async function refreshCustomerCategory(sql, customerId) {
  if (!customerId) return;
  const [c] = await sql`SELECT id, type, category FROM customers WHERE id = ${customerId}`;
  if (!c) return;
  if (["wholesale", "corporate", "event_planner", "retailer"].includes(c.category)) return;
  const [settings] = await sql`SELECT value FROM settings WHERE key = 'crm'`;
  const vipValue = Number(settings?.value?.vip_lifetime_value || 1500);
  const [s] = await sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(total),0)::numeric AS ltv FROM orders
    WHERE customer_id = ${customerId} AND deleted_at IS NULL AND status <> 'cancelled'`;
  let cat = "new";
  const typeMap = { wholesale: "wholesale", corporate: "corporate", planner: "event_planner", venue: "corporate" };
  if (typeMap[c.type]) cat = typeMap[c.type];
  else if (Number(s.ltv) >= vipValue || s.n >= 6) cat = "vip";
  else if (s.n >= 2) cat = "returning";
  if (cat !== c.category) await sql`UPDATE customers SET category = ${cat} WHERE id = ${customerId}`;
}

/* -------------------------------------------------------------- activity */

const OUTREACH = ["cold_call", "connected_call", "voicemail", "email", "instagram", "linkedin", "whatsapp", "follow_up"];

/*
 * After an activity is logged: stamp last-contact, advance early stages,
 * react to outcomes (meeting booked / not interested), and pause cadences
 * when the buyer has replied and needs a human.
 */
export async function afterActivity(sql, user, act, { pauseCadence = false } = {}) {
  if (!act.opportunity_id) return;
  const [opp] = await sql`SELECT * FROM opportunities WHERE id = ${act.opportunity_id} AND deleted_at IS NULL`;
  if (!opp) return;
  await sql`UPDATE opportunities SET last_contact_at = GREATEST(COALESCE(last_contact_at, ${act.occurred_at}), ${act.occurred_at}),
    next_action = CASE WHEN ${act.next_action || ""} <> '' THEN ${act.next_action || ""} ELSE next_action END,
    updated_at = now() WHERE id = ${opp.id}`;
  if (opp.status !== "open" && opp.status !== "nurture") return;

  let target = null;
  if (act.outcome === "meeting_booked") target = opp.pipeline === "b2b" ? "meeting_booked" : "consultation";
  else if (act.outcome === "not_interested") target = "closed_lost";
  else if (act.type === "meeting" && opp.pipeline === "b2b" && stageIndex("b2b", opp.stage) < stageIndex("b2b", "meeting_completed")) target = "meeting_completed";
  else if (act.type === "proposal" && stageIndex(opp.pipeline, opp.stage) < stageIndex(opp.pipeline, opp.pipeline === "b2b" ? "proposal_sent" : "quote_sent")) target = opp.pipeline === "b2b" ? "proposal_sent" : "quote_sent";
  else if (OUTREACH.includes(act.type) && ["new_prospect", "new_inquiry"].includes(opp.stage)) target = "contacted";
  else if (act.outcome === "dm_connected" && opp.pipeline === "b2b" && stageIndex("b2b", opp.stage) < stageIndex("b2b", "qualified")) target = "qualified";

  if (target && target !== opp.stage && (stageIndex(opp.pipeline, target) > stageIndex(opp.pipeline, opp.stage) || target === "closed_lost")) {
    await changeStage(sql, user, opp, target, { lostReason: "Not interested" });
  }
  if (pauseCadence) {
    await stopCadence(sql, opp.id, "paused", "Customer responded — handled manually");
  }
}

export const PIPELINE_STAGES = STAGES;
