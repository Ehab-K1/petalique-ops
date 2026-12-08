import { route, fail, int, str, num, dateOrNull, oneOf } from "@/lib/api";
import { can } from "@/lib/permissions";
import { calculate } from "@/lib/pricing";
import { logActivity } from "@/lib/activity";

/*
 * Saved profitability calculations (anyone) and account pricing agreements
 * (owners / managers only). Calculations are recomputed on the server so a
 * saved figure always matches the maths, never what a browser sent.
 */
export const POST = route(async ({ user, sql, crm, body: b }) => {
  if (b.agreement) {
    if (!can(user, "crm.pricing", crm)) fail(403, "Only owners and managers can set agreed prices.");
    const accountId = int(b.account_id);
    if (!accountId) fail(400, "Pick the account.");
    if (!str(b.product)) fail(400, "Product is required.");
    const price = num(b.unit_price);
    if (price == null || price < 0) fail(400, "Enter a valid unit price.");
    const [r] = await sql`INSERT INTO pricing_agreements (account_id, contract_id, product, unit_price, min_qty, discount_pct, valid_from, valid_to, notes, created_by)
      VALUES (${accountId}, ${int(b.contract_id)}, ${str(b.product, 160)}, ${price}, ${int(b.min_qty)}, ${Math.max(0, Math.min(100, num(b.discount_pct) || 0))},
              ${dateOrNull(b.valid_from)}, ${dateOrNull(b.valid_to)}, ${str(b.notes, 500)}, ${user.id}) RETURNING id`;
    await logActivity(sql, user, "created", "account", accountId, `set agreed price: ${str(b.product, 160)} at $${price}`);
    return { ok: true, id: r.id };
  }
  const result = calculate(b.inputs || {}, { targetMarginPct: crm.target_margin_pct, warnMarginPct: crm.margin_warning_pct, tiers: b.tiers || [] });
  if (result.errors.length) fail(400, result.errors.join(" · "));
  const [r] = await sql`INSERT INTO profit_calcs (label, order_kind, opportunity_id, invoice_id, po_id, inputs, results, created_by)
    VALUES (${str(b.label, 160)}, ${oneOf(b.order_kind, ["retail", "event", "corporate", "wholesale"], "retail")},
            ${int(b.opportunity_id)}, ${int(b.invoice_id)}, ${int(b.po_id)}, ${JSON.stringify({ ...result.inputs, tiers: b.tiers || [] })},
            ${JSON.stringify({ revenue: result.revenue, cogs: result.cogs, grossProfit: result.grossProfit, marginPct: result.marginPct,
              profitPerUnit: result.profitPerUnit, breakEvenPrice: result.breakEvenPrice, recommendedPrice: result.recommendedPrice })},
            ${user.id}) RETURNING id`;
  if (int(b.opportunity_id)) await logActivity(sql, user, "priced", "opportunity", int(b.opportunity_id), `saved a profit check — ${result.marginPct ?? 0}% est. gross margin`);
  return { ok: true, id: r.id };
});

export const PATCH = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.pricing", crm)) fail(403, "Only owners and managers can change agreed prices.");
  const id = int(b.id);
  const price = num(b.unit_price);
  if (price == null || price < 0) fail(400, "Enter a valid unit price.");
  await sql`UPDATE pricing_agreements SET product = ${str(b.product, 160)}, unit_price = ${price}, min_qty = ${int(b.min_qty)},
    discount_pct = ${Math.max(0, Math.min(100, num(b.discount_pct) || 0))}, valid_from = ${dateOrNull(b.valid_from)},
    valid_to = ${dateOrNull(b.valid_to)}, notes = ${str(b.notes, 500)} WHERE id = ${id}`;
  return { ok: true };
});

export const DELETE = route(async ({ user, sql, crm, body: b }) => {
  if (b.calc) {
    const [c] = await sql`SELECT created_by FROM profit_calcs WHERE id = ${int(b.id)}`;
    if (!c) fail(404, "Not found.");
    if (c.created_by !== user.id && !can(user, "crm.pricing", crm)) fail(403, "Not allowed.");
    await sql`UPDATE profit_calcs SET deleted_at = now() WHERE id = ${int(b.id)}`;
    return { ok: true };
  }
  if (!can(user, "crm.pricing", crm)) fail(403, "Only owners and managers can remove agreed prices.");
  await sql`UPDATE pricing_agreements SET deleted_at = now() WHERE id = ${int(b.id)}`;
  return { ok: true };
});
