import { route, fail, int, str, num, dateOrNull, oneOf } from "@/lib/api";
import { can } from "@/lib/permissions";
import { CONTRACT_STATUSES } from "@/lib/crm-constants";
import { logActivity } from "@/lib/activity";
import { addDays, daysBetween, isoDate } from "@/lib/dates";

function clean(b) {
  const prices = Array.isArray(b.agreed_prices)
    ? b.agreed_prices.map((p) => ({ product: str(p.product, 160), unit_price: Math.max(0, num(p.unit_price) || 0), min_qty: int(p.min_qty) })).filter((p) => p.product)
    : [];
  return {
    account_id: int(b.account_id), opportunity_id: int(b.opportunity_id), title: str(b.title, 160),
    status: oneOf(b.status, CONTRACT_STATUSES.map(([k]) => k), "draft"),
    start_date: dateOrNull(b.start_date), end_date: dateOrNull(b.end_date), renewal_date: dateOrNull(b.renewal_date),
    est_monthly_value: num(b.est_monthly_value), min_order_qty: str(b.min_order_qty, 200),
    product_requirements: str(b.product_requirements, 2000), agreed_prices: prices,
    volume_discounts: str(b.volume_discounts, 500), delivery_schedule: str(b.delivery_schedule, 300),
    billing_frequency: str(b.billing_frequency, 80), payment_terms: str(b.payment_terms, 120),
    deposit_requirements: str(b.deposit_requirements, 200), document_links: str(b.document_links, 1000),
    manager_id: int(b.manager_id), notes: str(b.notes, 4000),
  };
}

/* Agreed prices on a contract feed the account's price list (used to pre-fill quotes). */
async function syncPrices(sql, user, contractId, accountId, prices, from, to) {
  await sql`UPDATE pricing_agreements SET deleted_at = now() WHERE contract_id = ${contractId} AND deleted_at IS NULL`;
  for (const p of prices) {
    await sql`INSERT INTO pricing_agreements (account_id, contract_id, product, unit_price, min_qty, valid_from, valid_to, created_by)
      VALUES (${accountId}, ${contractId}, ${p.product}, ${p.unit_price}, ${p.min_qty}, ${from}, ${to}, ${user.id})`;
  }
}

export const POST = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.contracts", crm)) fail(403, "Only owners and managers can create contracts.");
  const c = clean(b);
  if (!c.account_id || !c.title) fail(400, "Account and title are required.");
  if (c.start_date && c.end_date && c.end_date < c.start_date) fail(400, "End date is before the start date.");
  const [row] = await sql`INSERT INTO contracts (account_id, opportunity_id, title, status, start_date, end_date, renewal_date,
      est_monthly_value, min_order_qty, product_requirements, agreed_prices, volume_discounts, delivery_schedule,
      billing_frequency, payment_terms, deposit_requirements, document_links, manager_id, notes, created_by)
    VALUES (${c.account_id}, ${c.opportunity_id}, ${c.title}, ${c.status}, ${c.start_date}, ${c.end_date}, ${c.renewal_date},
      ${c.est_monthly_value}, ${c.min_order_qty}, ${c.product_requirements}, ${JSON.stringify(c.agreed_prices)}, ${c.volume_discounts},
      ${c.delivery_schedule}, ${c.billing_frequency}, ${c.payment_terms}, ${c.deposit_requirements}, ${c.document_links},
      ${c.manager_id || user.id}, ${c.notes}, ${user.id}) RETURNING id`;
  await syncPrices(sql, user, row.id, c.account_id, c.agreed_prices, c.start_date, c.end_date);
  await sql`UPDATE accounts SET status = 'customer' WHERE id = ${c.account_id} AND ${c.status} = 'active'`;
  await logActivity(sql, user, "created", "contract", row.id, `created contract “${c.title}”`, { account_id: c.account_id });
  return { ok: true, id: row.id };
});

export const PATCH = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.contracts", crm)) fail(403, "Only owners and managers can change contracts.");
  const id = int(b.id);
  const [cur] = await sql`SELECT * FROM contracts WHERE id = ${id}`;
  if (!cur) fail(404, "Contract not found.");
  if (b.renew) {
    // roll the term forward by the same length; tasks for the old renewal close
    const start = cur.end_date ? addDays(isoDate(cur.end_date), 1) : isoDate(new Date());
    const len = cur.start_date && cur.end_date ? daysBetween(isoDate(cur.start_date), isoDate(cur.end_date)) : 364;
    const end = addDays(start, len);
    await sql`UPDATE contracts SET start_date = ${start}, end_date = ${end}, renewal_date = ${addDays(end, -30)},
      status = 'active', updated_at = now() WHERE id = ${id}`;
    await sql`UPDATE pricing_agreements SET valid_from = ${start}, valid_to = ${end} WHERE contract_id = ${id} AND deleted_at IS NULL`;
    await sql`UPDATE tasks SET status = 'done', completed_at = now() WHERE contract_id = ${id} AND type = 'contract_renewal' AND status = 'open'`;
    await logActivity(sql, user, "renewed", "contract", id, `renewed “${cur.title}” to ${end}`);
    return { ok: true };
  }
  if (b.status && !b.edit) {
    await sql`UPDATE contracts SET status = ${oneOf(b.status, CONTRACT_STATUSES.map(([k]) => k), cur.status)}, updated_at = now() WHERE id = ${id}`;
    return { ok: true };
  }
  const c = clean({ ...cur, ...b });
  await sql`UPDATE contracts SET title = ${c.title}, status = ${c.status}, start_date = ${c.start_date}, end_date = ${c.end_date},
    renewal_date = ${c.renewal_date}, est_monthly_value = ${c.est_monthly_value}, min_order_qty = ${c.min_order_qty},
    product_requirements = ${c.product_requirements}, agreed_prices = ${JSON.stringify(c.agreed_prices)},
    volume_discounts = ${c.volume_discounts}, delivery_schedule = ${c.delivery_schedule}, billing_frequency = ${c.billing_frequency},
    payment_terms = ${c.payment_terms}, deposit_requirements = ${c.deposit_requirements}, document_links = ${c.document_links},
    manager_id = ${c.manager_id}, notes = ${c.notes}, updated_at = now() WHERE id = ${id}`;
  await syncPrices(sql, user, id, cur.account_id, c.agreed_prices, c.start_date, c.end_date);
  await logActivity(sql, user, "updated", "contract", id, `updated contract “${c.title}”`);
  return { ok: true };
});

export const DELETE = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.contracts", crm)) fail(403, "Only owners and managers can remove contracts.");
  await sql`UPDATE contracts SET deleted_at = now() WHERE id = ${int(b.id)}`;
  await sql`UPDATE pricing_agreements SET deleted_at = now() WHERE contract_id = ${int(b.id)} AND deleted_at IS NULL`;
  return { ok: true, undoable: false };
});
