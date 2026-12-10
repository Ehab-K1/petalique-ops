/*
 * Online store orders on the board. Each store order becomes one order here,
 * found again by its store id, so a repeat notification changes nothing and a
 * later edit in the store updates the same order. Money is recorded from the
 * store's own figures, once per payment and once per refund.
 */
import { logActivity } from "@/lib/activity";
import { findOrCreateCustomer, syncOrderPayment } from "@/lib/sync";
import { refreshCustomerCategory } from "@/lib/crm";
import { isoDate, todayISO, shortDate } from "@/lib/dates";
import { money } from "@/lib/payments/format.js";
import { parseShopifyOrder, zonedDay, DATE_RULES, DEFAULT_DATE_RULES } from "./parse.js";

/* who the activity log names for what the store sends */
export const STORE = { id: null, name: "Online store" };

/* The date fields on the Pétalique store's product pages, so their rules can be set before the first order. */
const KNOWN_LABELS = [
  "Pickup or delivery date", "Wedding date", "Your prep Friday", "Mehndi or haldi date",
  "Mehndi date", "Event date", "Proposal date", "First delivery date",
];

export const DEFAULT_SHOPIFY = {
  enabled: true,
  pos: true,
  cardField: "Card message",
  dateRules: { ...DEFAULT_DATE_RULES },
  labels: KNOWN_LABELS,
  shop: "",
};

export function mergeShopify(stored) {
  const s = stored && typeof stored === "object" ? stored : {};
  const rules = {};
  for (const [k, v] of Object.entries({ ...DEFAULT_DATE_RULES, ...(s.dateRules || {}) })) {
    const key = String(k).trim().toLowerCase().slice(0, 80);
    if (key && DATE_RULES[v]) rules[key] = v;
  }
  const labels = [...new Set([...(Array.isArray(s.labels) ? s.labels : KNOWN_LABELS)].map((x) => String(x).trim().slice(0, 80)).filter(Boolean))].slice(0, 40);
  return {
    enabled: s.enabled === undefined ? true : !!s.enabled,
    pos: s.pos === undefined ? true : !!s.pos,
    cardField: String(s.cardField || "Card message").trim().slice(0, 80) || "Card message",
    dateRules: rules,
    labels,
    shop: /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(String(s.shop || "")) ? s.shop : "",
  };
}

export async function getShopify(sql) {
  try {
    const r = await sql`SELECT value FROM settings WHERE key = 'shopify'`;
    return mergeShopify(r[0]?.value);
  } catch {
    return mergeShopify(null);
  }
}

export async function saveShopify(sql, next) {
  const clean = mergeShopify(next);
  await sql`INSERT INTO settings (key, value, updated_at) VALUES ('shopify', ${JSON.stringify(clean)}, now())
    ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(clean)}, updated_at = now()`;
  return clean;
}

export function shopifyConfig(env = process.env) {
  const secret = String(env.SHOPIFY_WEBHOOK_SECRET || "").trim();
  return { hasSecret: secret.length >= 16, secret };
}

/* The store admin page for an order, when the shop is known. */
export function adminOrderUrl(shop, ref) {
  const handle = String(shop || "").replace(/\.myshopify\.com$/, "");
  const id = String(ref || "").replace(/^shopify:/, "");
  if (!handle || !/^\d+$/.test(id)) return "";
  return `https://admin.shopify.com/store/${handle}/orders/${id}`;
}

/* the fields the store fills, as the board keeps them */
function snapshotOf(p) {
  return {
    recipient_name: p.recipient.name,
    recipient_phone: p.recipient.phone,
    card_message: p.cardMessage,
    address: p.address,
    delivery_date: p.date,
    fulfillment_type: p.fulfillment,
    items_desc: p.itemsDesc,
    total: p.total,
    occasion: p.occasion,
    event_date: p.eventDate || "",
    notes: p.notes,
    needs_check: p.checks.join(" "),
  };
}

const norm = (field, v) => {
  if (v == null) return "";
  if (field === "total") return (Math.round((Number(v) || 0) * 100) / 100).toFixed(2);
  if (field === "delivery_date" || field === "event_date") return isoDate(v);
  return String(v).trim();
};

async function recordMoney(sql, orderId, customerId, customerName, p) {
  let added = 0;
  const suffix = p.test ? " (test)" : "";
  if (p.paid > 0) {
    const r = await sql`INSERT INTO payments
        (order_id, customer_id, customer_name, amount, method, paid_date, reference, notes, provider, provider_ref, livemode)
      VALUES (${orderId}, ${customerId}, ${customerName}, ${p.paid}, 'shopify', ${p.placed},
              ${`Online store ${p.name}${suffix}`.slice(0, 120)},
              ${p.test ? "Test order from the store. No real money moved; delete it when you're done testing." : "Paid at the store's checkout."},
              'shopify', ${`order:${p.ref}`}, ${!p.test})
      ON CONFLICT (provider, provider_ref) WHERE provider_ref <> '' DO NOTHING RETURNING id`;
    added += r.length;
  }
  for (const rf of p.refunds) {
    const r = await sql`INSERT INTO payments
        (order_id, customer_id, customer_name, amount, method, paid_date, reference, notes, provider, provider_ref, livemode)
      VALUES (${orderId}, ${customerId}, ${customerName}, ${-rf.amount}, 'shopify', ${zonedDay(rf.at) || todayISO()},
              ${`Online store refund ${p.name}${suffix}`.slice(0, 120)}, ${"Refunded in the store."},
              'shopify', ${`refund:${rf.id}`}, ${!p.test})
      ON CONFLICT (provider, provider_ref) WHERE provider_ref <> '' DO NOTHING RETURNING id`;
    if (r.length) {
      added += 1;
      await logActivity(sql, STORE, "payment", "order", orderId, `${money(rf.amount)} refunded in the store on ${p.name}`);
    }
  }
  return added;
}

async function releaseStems(sql, orderId) {
  await sql`UPDATE inventory_batches SET status = 'available', assigned_order_id = NULL WHERE assigned_order_id = ${orderId} AND status = 'reserved'`;
}

/*
 * One notification from the store. Returns { orderId, action } where action is
 * created | updated | unchanged | ignored.
 */
export async function importShopifyOrder(sql, raw, { topic = "orders/create", shop = "" } = {}) {
  if (!raw || typeof raw !== "object" || !raw.id || !Array.isArray(raw.line_items)) return { action: "ignored", reason: "not an order" };
  const settings = await getShopify(sql);
  const p = parseShopifyOrder(raw, settings);
  if (p.pos && !settings.pos) return { action: "ignored", reason: "in-person sales are switched off" };
  const ref = `shopify:${p.ref}`;

  // remember the store and the date fields it uses, for Settings
  const seenLabels = p.dates.map((d) => d.label).filter(Boolean);
  const newLabels = seenLabels.filter((l) => !settings.labels.some((x) => x.toLowerCase() === l.toLowerCase()));
  if ((shop && !settings.shop) || newLabels.length) {
    await saveShopify(sql, { ...settings, shop: settings.shop || shop, labels: [...settings.labels, ...newLabels] });
  }

  const snap = snapshotOf(p);
  const ext = { snap, tax: p.tax, net: p.net, name: p.name, test: p.test, pos: p.pos, financial_status: p.financialStatus, labels: seenLabels };
  let [existing] = await sql`SELECT * FROM orders WHERE external_ref = ${ref}`;

  if (!existing) {
    const customerId = await findOrCreateCustomer(sql, { name: p.buyer.name, phone: p.buyer.phone, email: p.buyer.email });
    const status = p.cancelled ? "cancelled" : p.pos ? "picked_up" : p.paid > 0 ? "confirmed" : "pending";
    const inserted = await sql`INSERT INTO orders
        (customer_id, customer_name, phone, email, order_type, items_desc, delivery_date, delivery_time, address,
         payment_status, total, notes, fulfillment_type, occasion, source, status, marketing_optin,
         recipient_name, recipient_phone, card_message, event_date, external_ref, external_name, ext_data, lines, needs_check)
      VALUES (${customerId}, ${p.buyer.name}, ${p.buyer.phone}, ${p.buyer.email}, 'retail', ${p.itemsDesc},
              ${p.date}, '', ${p.address}, 'unpaid', ${p.total}, ${p.notes}, ${p.fulfillment}, ${p.occasion}, 'shopify', ${status},
              ${p.marketingOptin}, ${p.recipient.name}, ${p.recipient.phone}, ${p.cardMessage}, ${p.eventDate || null},
              ${ref}, ${p.name}, ${JSON.stringify(ext)}, ${JSON.stringify(p.lines)}, ${snap.needs_check})
      ON CONFLICT (external_ref) WHERE external_ref IS NOT NULL DO NOTHING
      RETURNING id`;
    if (inserted[0]) {
      const orderId = inserted[0].id;
      if (p.pos) {
        try { await sql`UPDATE orders SET fulfilled_at = COALESCE(fulfilled_at, now()) WHERE id = ${orderId}`; } catch { /* v5 column */ }
      }
      await recordMoney(sql, orderId, customerId, p.buyer.name, p);
      await syncOrderPayment(sql, orderId);
      if (p.marketingOptin && customerId) {
        try {
          await sql`UPDATE customers SET consent_type = 'express', consent_date = ${todayISO()}::date
            WHERE id = ${customerId} AND COALESCE(consent_type, 'none') IN ('none', 'implied')`;
        } catch { /* CRM columns not there yet */ }
      }
      const what = p.pos
        ? `${p.name} sold in person through the store's point of sale — ${p.itemsDesc}`
        : `${p.name} came in from the online store${p.test ? " (test)" : ""} — ${p.itemsDesc}, ${p.fulfillment} on ${shortDate(p.date)}`;
      await logActivity(sql, STORE, "created", "order", orderId, what.slice(0, 300), { external_ref: ref });
      try {
        if (globalThis.__pfSchemaReady4) await refreshCustomerCategory(sql, customerId);
      } catch { /* category refresh is a nicety */ }
      return { orderId, action: "created", parsed: p };
    }
    // a second notification for the same order got in first: update that one
    [existing] = await sql`SELECT * FROM orders WHERE external_ref = ${ref}`;
    if (!existing) return { action: "ignored", reason: "race" };
  }

  const orderId = existing.id;
  const prev = existing.ext_data?.snap || {};
  const changes = {};
  for (const field of Object.keys(snap)) {
    const was = norm(field, prev[field]);
    const now = norm(field, existing[field]);
    const next = norm(field, snap[field]);
    // only what the store changed, and only where the team hasn't changed it here
    if (next !== was && now === was) changes[field] = snap[field];
  }
  const moneyAdded = await recordMoney(sql, orderId, existing.customer_id, existing.customer_name, p);

  if (existing.deleted_at) {
    if (moneyAdded) await syncOrderPayment(sql, orderId);
    await sql`UPDATE orders SET ext_data = ${JSON.stringify(ext)} WHERE id = ${orderId}`;
    return { orderId, action: "unchanged", reason: "in the trash" };
  }

  const sets = { ...changes };
  let statusNote = "";
  if (p.cancelled && existing.status !== "cancelled") {
    if (["delivered", "picked_up"].includes(existing.status)) {
      sets.needs_check = "Cancelled in the store after it went out: check the refund.";
      statusNote = "was cancelled in the store after it went out";
    } else {
      sets.status = "cancelled";
      statusNote = "was cancelled in the store";
    }
  } else if (!p.cancelled && existing.status === "pending" && p.paid > 0) {
    sets.status = "confirmed";
    statusNote = "was paid in the store";
  }

  const fieldsChanged = Object.keys(changes);
  await sql`UPDATE orders SET
      recipient_name = ${sets.recipient_name ?? existing.recipient_name},
      recipient_phone = ${sets.recipient_phone ?? existing.recipient_phone},
      card_message = ${sets.card_message ?? existing.card_message},
      address = ${sets.address ?? existing.address},
      delivery_date = ${sets.delivery_date ?? isoDate(existing.delivery_date)},
      fulfillment_type = ${sets.fulfillment_type ?? existing.fulfillment_type},
      items_desc = ${sets.items_desc ?? existing.items_desc},
      total = ${sets.total ?? existing.total},
      occasion = ${sets.occasion ?? existing.occasion},
      event_date = ${sets.event_date !== undefined ? (sets.event_date || null) : (existing.event_date ? isoDate(existing.event_date) : null)},
      notes = ${sets.notes ?? existing.notes},
      needs_check = ${sets.needs_check ?? existing.needs_check},
      status = ${sets.status ?? existing.status},
      lines = ${JSON.stringify(p.lines)},
      external_name = ${p.name || existing.external_name},
      ext_data = ${JSON.stringify(ext)},
      updated_at = now()
    WHERE id = ${orderId}`;
  if (sets.status === "cancelled") await releaseStems(sql, orderId);
  if (fieldsChanged.length || moneyAdded) await syncOrderPayment(sql, orderId);

  const words = { recipient_name: "recipient", recipient_phone: "recipient's phone", card_message: "card message", address: "address",
    delivery_date: "date", fulfillment_type: "pickup or delivery", items_desc: "items", total: "total", occasion: "occasion",
    event_date: "event date", notes: "notes", needs_check: "check note" };
  if (statusNote) await logActivity(sql, STORE, "status", "order", orderId, `${p.name} ${statusNote}`);
  if (fieldsChanged.length) {
    await logActivity(sql, STORE, "updated", "order", orderId,
      `${p.name} was changed in the store: ${fieldsChanged.map((f) => words[f] || f).join(", ")}`, { fields: fieldsChanged });
  }
  return { orderId, action: fieldsChanged.length || statusNote || moneyAdded ? "updated" : "unchanged", parsed: p };
}
