import crypto from "crypto";
import { route, fail, int, str, num, dateOrNull, oneOf, withIdempotency } from "@/lib/api";
import { canTouch, can } from "@/lib/permissions";
import { poTotals } from "@/lib/pricing";
import { findOrCreateCustomer, syncOrderPayment } from "@/lib/sync";
import { industryToCustomerType, nextDocNumber, changeStage, refreshCustomerCategory } from "@/lib/crm";
import { generateOccurrences } from "@/lib/housekeeping";
import { logActivity } from "@/lib/activity";
import { addDays, todayISO, isoDate } from "@/lib/dates";

function cleanItems(items) {
  return (Array.isArray(items) ? items : [])
    .map((it) => ({ product: str(it.product, 160), qty: Math.max(0, num(it.qty) || 0), unit_price: Math.max(0, num(it.unit_price) || 0), discount_pct: Math.max(0, Math.min(100, num(it.discount_pct) || 0)) }))
    .filter((it) => it.product && it.qty > 0);
}

async function loadAccount(sql, user, crm, id) {
  const [a] = await sql`SELECT * FROM accounts WHERE id = ${id} AND deleted_at IS NULL`;
  if (!a) fail(404, "Account not found.");
  if (!canTouch(user, crm, a)) fail(403, "This account belongs to another team member.");
  return a;
}

export const POST = route(async ({ user, sql, crm, body: b }) => {
  const accountId = int(b.account_id);
  await loadAccount(sql, user, crm, accountId);
  const items = cleanItems(b.items);
  if (!items.length) fail(400, "Add at least one product line with a quantity.");
  const date = dateOrNull(b.fulfilment_date);
  if (!date) fail(400, "Pick a fulfilment date.");
  const recurrence = oneOf(b.recurrence, ["", "weekly", "biweekly", "monthly"], "");
  const [po] = await sql`INSERT INTO purchase_orders (po_number, account_id, contract_id, opportunity_id, items, tax_rate, delivery_cost,
      fulfilment_date, est_direct_costs, status, recurrence, recurrence_end, notes, created_by)
    VALUES (${str(b.po_number, 60)}, ${accountId}, ${int(b.contract_id)}, ${int(b.opportunity_id)}, ${JSON.stringify(items)},
      ${num(b.tax_rate) ?? 13}, ${Math.max(0, num(b.delivery_cost) || 0)}, ${date}, ${Math.max(0, num(b.est_direct_costs) || 0)},
      'review', ${recurrence}, ${dateOrNull(b.recurrence_end)}, ${str(b.notes, 2000)}, ${user.id}) RETURNING id`;
  // a trial PO moves its deal along
  if (int(b.opportunity_id)) {
    const [o] = await sql`SELECT * FROM opportunities WHERE id = ${int(b.opportunity_id)}`;
    if (o && o.pipeline === "b2b" && o.status === "open" && ["new_prospect", "contacted", "qualified", "meeting_booked", "meeting_completed", "proposal_sent", "negotiation"].includes(o.stage)) {
      await changeStage(sql, user, o, "trial_po");
    }
  }
  await logActivity(sql, user, "created", "purchase_order", po.id, `logged PO ${str(b.po_number, 60) || `#${po.id}`}`, { account_id: accountId });
  return { ok: true, id: po.id };
});

export const PATCH = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [po] = await sql`SELECT * FROM purchase_orders WHERE id = ${id} AND deleted_at IS NULL`;
  if (!po) fail(404, "Purchase order not found.");
  const account = await loadAccount(sql, user, crm, po.account_id);

  /* Approve → order (+ invoice) in the existing modules. One order per PO, ever. */
  if (b.approve) {
    const review = b.review || {};
    if (!review.qty || !review.capacity || !review.inventory || !review.pricing) {
      fail(400, "Tick all four review checks (quantity, production capacity, inventory, pricing) before approving.");
    }
    return withIdempotency(sql, b.idempotency_key, "po-approve", async () => {
      let orderId = po.order_id;
      if (!orderId) {
        const claim = await sql`UPDATE purchase_orders SET approve_lock = now()
          WHERE id = ${id} AND order_id IS NULL AND (approve_lock IS NULL OR approve_lock < now() - interval '2 minutes') RETURNING id`;
        if (!claim.length) {
          const [again] = await sql`SELECT order_id FROM purchase_orders WHERE id = ${id}`;
          if (!again?.order_id) fail(409, "This PO is being approved right now.");
          orderId = again.order_id;
        } else {
          try {
            const [dm] = await sql`SELECT * FROM contacts WHERE account_id = ${account.id} AND deleted_at IS NULL ORDER BY is_primary DESC, is_decision_maker DESC, id LIMIT 1`;
            const customerId = account.customer_id || await findOrCreateCustomer(sql, {
              name: dm?.name || account.name, phone: dm?.phone || account.phone, email: dm?.email || account.email,
              type: industryToCustomerType(account.industry), company: account.name,
            });
            const t = poTotals(po);
            const desc = t.lines.map((l) => `${l.qty}× ${l.product}`).join(", ").slice(0, 500);
            const [o] = await sql`WITH o AS (
                INSERT INTO orders (customer_id, customer_name, phone, email, order_type, items_desc, delivery_date, address,
                                    payment_status, total, notes, fulfillment_type, assigned_user_id, source, status, po_id, opportunity_id)
                VALUES (${customerId}, ${account.name}, ${dm?.phone || account.phone || ""}, ${dm?.email || account.email || ""}, 'wholesale',
                        ${desc}, ${isoDate(po.fulfilment_date)}, ${[account.address, account.city].filter(Boolean).join(", ")}, 'unpaid',
                        ${t.total}, ${`PO ${po.po_number || `#${po.id}`}${po.parent_id ? ` (recurring from #${po.parent_id})` : ""}`},
                        ${account.address ? "delivery" : "pickup"}, ${account.owner_id}, 'po', 'confirmed', ${po.id}, ${po.opportunity_id})
                RETURNING id
              ), link AS (
                UPDATE purchase_orders SET order_id = (SELECT id FROM o), status = 'approved', review = ${JSON.stringify({ ...review, by: user.name, at: new Date().toISOString() })},
                  approved_by = ${user.id}, approved_at = now(), updated_at = now()
                WHERE id = ${id} RETURNING id
              ), acct AS (
                UPDATE accounts SET customer_id = COALESCE(customer_id, ${customerId}), status = 'customer' WHERE id = ${account.id} RETURNING id
              )
              SELECT id FROM o`;
            orderId = o.id;
            await refreshCustomerCategory(sql, customerId);
            await logActivity(sql, user, "converted", "order", orderId, `created order #${orderId} from PO ${po.po_number || `#${po.id}`}`, { po_id: po.id });
          } finally {
            await sql`UPDATE purchase_orders SET approve_lock = NULL WHERE id = ${id}`;
          }
        }
      }
      let invoice = null;
      if (b.create_invoice) invoice = await ensurePoInvoice(sql, user, id, orderId);
      return { ok: true, orderId, invoiceId: invoice?.id || null, invoiceNumber: invoice?.number || null };
    });
  }

  if (b.invoice) {
    if (!po.order_id) fail(400, "Approve the PO first.");
    const inv = await ensurePoInvoice(sql, user, id, po.order_id);
    return { ok: true, invoiceId: inv.id, invoiceNumber: inv.number };
  }

  if (b.generate) {
    if (!po.recurrence) fail(400, "This PO isn't recurring.");
    const n = await generateOccurrences(sql, po, addDays(todayISO(), Math.min(120, Math.max(7, int(b.days) || 42))));
    return { ok: true, created: n };
  }

  if (b.status) {
    const status = oneOf(b.status, ["draft", "review", "approved", "in_production", "fulfilled", "cancelled"], po.status);
    await sql`UPDATE purchase_orders SET status = ${status}, updated_at = now() WHERE id = ${id}`;
    if (po.order_id) {
      // the order follows the PO
      const map = { in_production: "prepping", fulfilled: null, cancelled: "cancelled" };
      if (status === "fulfilled") {
        await sql`UPDATE orders SET status = CASE WHEN fulfillment_type = 'pickup' THEN 'picked_up' ELSE 'delivered' END, updated_at = now()
          WHERE id = ${po.order_id} AND status NOT IN ('delivered','picked_up','cancelled')`;
        try { await sql`UPDATE orders SET fulfilled_at = COALESCE(fulfilled_at, now()) WHERE id = ${po.order_id}`; } catch { /* pre-v5 */ }
      } else if (map[status]) {
        await sql`UPDATE orders SET status = ${map[status]}, updated_at = now() WHERE id = ${po.order_id} AND status NOT IN ('delivered','picked_up')`;
      }
    }
    // a fulfilled trial PO wins its deal (linked to this order, so no second order is created)
    if (status === "fulfilled" && po.opportunity_id) {
      const [o] = await sql`SELECT * FROM opportunities WHERE id = ${po.opportunity_id} AND deleted_at IS NULL`;
      if (o && o.status === "open" && o.stage === "trial_po") {
        await sql`UPDATE opportunities SET order_id = COALESCE(order_id, ${po.order_id}) WHERE id = ${o.id}`;
        await changeStage(sql, user, { ...o, order_id: o.order_id || po.order_id }, "closed_won", { fromOrder: true });
      }
    }
    if (status === "cancelled" && po.recurrence && !po.parent_id && b.stop_recurring) {
      await sql`UPDATE purchase_orders SET status = 'cancelled' WHERE parent_id = ${id} AND status IN ('draft','review')`;
    }
    await logActivity(sql, user, "status", "purchase_order", id, `marked PO ${po.po_number || `#${id}`} ${status}`);
    return { ok: true };
  }

  if (b.actuals) {
    await sql`UPDATE purchase_orders SET actual_direct_costs = ${num(b.actual_direct_costs)}, updated_at = now() WHERE id = ${id}`;
    return { ok: true };
  }

  if (b.edit) {
    if (po.order_id && !can(user, "crm.contracts", crm)) fail(403, "Approved POs can only be edited by a manager.");
    const items = cleanItems(b.items);
    if (!items.length) fail(400, "Add at least one product line.");
    await sql`UPDATE purchase_orders SET po_number = ${str(b.po_number, 60)}, contract_id = ${int(b.contract_id)}, items = ${JSON.stringify(items)},
      tax_rate = ${num(b.tax_rate) ?? 13}, delivery_cost = ${Math.max(0, num(b.delivery_cost) || 0)},
      fulfilment_date = ${dateOrNull(b.fulfilment_date) || isoDate(po.fulfilment_date)}, est_direct_costs = ${Math.max(0, num(b.est_direct_costs) || 0)},
      actual_direct_costs = ${num(b.actual_direct_costs)}, recurrence = ${po.parent_id ? "" : oneOf(b.recurrence, ["", "weekly", "biweekly", "monthly"], "")},
      recurrence_end = ${dateOrNull(b.recurrence_end)}, notes = ${str(b.notes, 2000)}, updated_at = now() WHERE id = ${id}`;
    if (po.order_id) {
      const t = poTotals({ ...po, items, tax_rate: num(b.tax_rate) ?? 13, delivery_cost: num(b.delivery_cost) || 0 });
      await sql`UPDATE orders SET total = ${t.total}, items_desc = ${t.lines.map((l) => `${l.qty}× ${l.product}`).join(", ").slice(0, 500)}, updated_at = now() WHERE id = ${po.order_id}`;
      await syncOrderPayment(sql, po.order_id);
    }
    return { ok: true };
  }
  return { ok: true };
});

/* Invoice built from the PO lines (not one lump sum) — only ever one per PO. */
async function ensurePoInvoice(sql, user, poId, orderId) {
  const [po] = await sql`SELECT * FROM purchase_orders WHERE id = ${poId}`;
  if (po.invoice_id) {
    const [i] = await sql`SELECT id, number FROM invoices WHERE id = ${po.invoice_id} AND deleted_at IS NULL`;
    if (i) return i;
  }
  const [o] = await sql`SELECT * FROM orders WHERE id = ${orderId}`;
  const [contract] = po.contract_id ? await sql`SELECT payment_terms FROM contracts WHERE id = ${po.contract_id}` : [null];
  const termsDays = Number(String(contract?.payment_terms || "").match(/(\d+)/)?.[1] || 14);
  const items = poTotals(po).lines.map((l) => ({
    section: "", name: l.product, detail: l.discount_pct ? `${l.discount_pct}% volume discount applied` : "", qty: l.qty,
    price: Math.round(l.unit_price * (1 - l.discount_pct / 100) * 100) / 100,
  }));
  if (Number(po.delivery_cost) > 0) items.push({ section: "", name: "Delivery", detail: "", qty: 1, price: Number(po.delivery_cost) });
  const number = await nextDocNumber(sql, "invoice");
  const rows = await sql`INSERT INTO invoices (number, kind, status, customer_id, customer_name, customer_email, customer_phone,
      customer_address, order_id, items, tax_rate, discount, issue_date, due_date, notes, token, po_id, opportunity_id)
    SELECT ${number}, 'invoice', 'draft', ${o.customer_id}, ${o.customer_name}, ${o.email || ""}, ${o.phone || ""}, ${o.address || ""},
      ${orderId}, ${JSON.stringify(items)}, ${Number(po.tax_rate) || 0}, 0, ${todayISO()}, ${addDays(todayISO(), termsDays)},
      ${`PO ${po.po_number || `#${po.id}`}${contract?.payment_terms ? ` · Terms: ${contract.payment_terms}` : ""}`},
      ${crypto.randomBytes(16).toString("hex")}, ${po.id}, ${po.opportunity_id}
    WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE po_id = ${po.id} AND kind = 'invoice' AND deleted_at IS NULL)
    RETURNING id, number`;
  const inv = rows[0] || (await sql`SELECT id, number FROM invoices WHERE po_id = ${po.id} AND kind = 'invoice' AND deleted_at IS NULL LIMIT 1`)[0];
  await sql`UPDATE purchase_orders SET invoice_id = ${inv.id} WHERE id = ${po.id}`;
  if (rows[0]) await logActivity(sql, user, "created", "invoice", inv.id, `created ${inv.number} from PO ${po.po_number || `#${po.id}`}`);
  await syncOrderPayment(sql, orderId);
  return inv;
}

export const DELETE = route(async ({ user, sql, crm, body: b }) => {
  const id = int(b.id);
  const [po] = await sql`SELECT * FROM purchase_orders WHERE id = ${id}`;
  if (!po) fail(404, "Not found.");
  await loadAccount(sql, user, crm, po.account_id);
  if (po.order_id) fail(400, "This PO already created an order — cancel it instead of deleting.");
  await sql`UPDATE purchase_orders SET deleted_at = now() WHERE id = ${id}`;
  return { ok: true };
});
