/*
 * Pricing & profitability maths — pure functions, shared by the calculator UI
 * and the server (saved calculations, PO profit). Everything here is ESTIMATED
 * GROSS profit: revenue before sales tax minus direct costs of the order.
 * Rent, wages not tied to the order, software etc. are overheads → net profit
 * is a different number and is not calculated here.
 */

const FIELDS = [
  "qty", "unit_price", "flower_cost", "packaging_cost", "labour_cost", "material_cost",
  "delivery_cost", "wastage_pct", "discount_pct", "discount_amount", "other_cost",
];

function n(v) {
  if (v === "" || v == null) return 0;
  const x = Number(v);
  return Number.isFinite(x) ? x : NaN;
}
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

export function validateInputs(raw) {
  const errors = [];
  const v = {};
  for (const f of FIELDS) {
    const x = n(raw?.[f]);
    if (Number.isNaN(x)) { errors.push(`${label(f)} must be a number`); v[f] = 0; continue; }
    if (x < 0) { errors.push(`${label(f)} can't be negative`); v[f] = 0; continue; }
    v[f] = x;
  }
  if (v.wastage_pct > 100) errors.push("Wastage can't be more than 100%");
  if (v.discount_pct > 100) errors.push("Discount can't be more than 100%");
  if (!Number.isInteger(v.qty) && v.qty > 0) errors.push("Quantity should be a whole number");
  v.wastage_pct = Math.min(v.wastage_pct, 100);
  v.discount_pct = Math.min(v.discount_pct, 100);
  return { values: v, errors };
}

function label(f) {
  return {
    qty: "Quantity", unit_price: "Selling price", flower_cost: "Flower cost", packaging_cost: "Packaging cost",
    labour_cost: "Labour cost", material_cost: "Other materials", delivery_cost: "Delivery cost",
    wastage_pct: "Wastage", discount_pct: "Discount %", discount_amount: "Discount $", other_cost: "Other direct costs",
  }[f] || f;
}

/* Core calculation. Per-unit costs × quantity + per-order costs. */
export function calculate(raw, { targetMarginPct = 55, warnMarginPct = 30, tiers = [] } = {}) {
  const { values: v, errors } = validateInputs(raw);
  const out = compute(v, targetMarginPct);
  const warnings = [];
  if (v.qty === 0) warnings.push({ level: "info", text: "Enter a quantity to see per-unit figures." });
  if (out.revenue === 0 && v.qty > 0) warnings.push({ level: "danger", text: "No revenue — the discount wipes out the price." });
  if (out.grossProfit < 0) warnings.push({ level: "danger", text: `This order loses ${fmt(-out.grossProfit)} before overheads.` });
  else if (out.marginPct != null && out.marginPct < warnMarginPct) {
    warnings.push({ level: "warn", text: `Margin ${out.marginPct.toFixed(1)}% is below the ${warnMarginPct}% guideline. You can still quote it — just make sure it's on purpose.` });
  }
  if (v.qty > 0 && v.flower_cost > 0 && v.wastage_pct === 0) {
    warnings.push({ level: "info", text: "No wastage entered — most florists plan 10–15% for stems lost in conditioning." });
  }
  // volume discount effect: same order at each tier's discount
  const volume = (tiers || [])
    .filter((t) => Number(t.min_qty) > 0)
    .map((t) => {
      const qty = Math.max(v.qty, Number(t.min_qty));
      const c = compute({ ...v, qty, discount_pct: Math.min(100, Math.max(0, Number(t.discount_pct) || 0)) }, targetMarginPct);
      return { min_qty: Number(t.min_qty), discount_pct: Number(t.discount_pct) || 0, qty, revenue: c.revenue, grossProfit: c.grossProfit, marginPct: c.marginPct, profitPerUnit: c.profitPerUnit };
    });
  return { ...out, errors, warnings, volume, inputs: v };
}

function compute(v, targetMarginPct) {
  const gross = v.qty * v.unit_price;
  const discount = Math.min(gross, gross * (v.discount_pct / 100) + v.discount_amount);
  const revenue = Math.max(0, gross - discount);
  const flowerWithWaste = v.flower_cost * (1 + v.wastage_pct / 100);
  const unitCost = flowerWithWaste + v.packaging_cost + v.labour_cost + v.material_cost;
  const wastageCost = v.qty * v.flower_cost * (v.wastage_pct / 100);
  const cogs = v.qty * unitCost + v.delivery_cost + v.other_cost;
  const grossProfit = revenue - cogs;
  const marginPct = revenue > 0 ? (grossProfit / revenue) * 100 : null;
  const keep = 1 - v.discount_pct / 100; // share of list price kept after % discount
  const priceFor = (targetRevenue) => (v.qty > 0 && keep > 0 ? (targetRevenue + v.discount_amount) / (v.qty * keep) : null);
  const m = Math.min(95, Math.max(1, Number(targetMarginPct) || 55)) / 100;
  return {
    grossRevenue: r2(gross),
    discount: r2(discount),
    revenue: r2(revenue),
    unitCost: r2(unitCost),
    wastageCost: r2(wastageCost),
    cogs: r2(cogs),
    grossProfit: r2(grossProfit),
    marginPct: marginPct == null ? null : Math.round(marginPct * 10) / 10,
    markup: cogs > 0 ? Math.round((revenue / cogs) * 100) / 100 : null,
    profitPerUnit: v.qty > 0 ? r2(grossProfit / v.qty) : null,
    breakEvenPrice: r2(priceFor(cogs)),
    recommendedPrice: r2(priceFor(cogs / (1 - m))),
    targetMarginPct: m * 100,
  };
}

function fmt(x) {
  return "$" + Number(x).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* Purchase order totals: line items with per-line discount, tax, delivery; estimated vs actual profit. */
export function poTotals(po) {
  const items = Array.isArray(po?.items) ? po.items : [];
  const lines = items.map((it) => {
    const qty = Math.max(0, Number(it.qty) || 0);
    const price = Math.max(0, Number(it.unit_price) || 0);
    const disc = Math.min(100, Math.max(0, Number(it.discount_pct) || 0));
    const total = qty * price * (1 - disc / 100);
    return { ...it, qty, unit_price: price, discount_pct: disc, total: r2(total) };
  });
  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  const delivery = Math.max(0, Number(po?.delivery_cost) || 0);
  const taxable = subtotal + delivery;
  const tax = taxable * (Math.max(0, Number(po?.tax_rate) || 0) / 100);
  const estCost = Math.max(0, Number(po?.est_direct_costs) || 0);
  const actCost = po?.actual_direct_costs == null || po.actual_direct_costs === "" ? null : Math.max(0, Number(po.actual_direct_costs) || 0);
  // profit is measured on revenue before sales tax (tax isn't the studio's money)
  return {
    lines,
    subtotal: r2(subtotal),
    delivery: r2(delivery),
    tax: r2(tax),
    total: r2(taxable + tax),
    revenue: r2(taxable),
    estGrossProfit: r2(taxable - estCost),
    actualGrossProfit: actCost == null ? null : r2(taxable - actCost),
    estMarginPct: taxable > 0 ? Math.round(((taxable - estCost) / taxable) * 1000) / 10 : null,
    actualMarginPct: actCost == null || taxable <= 0 ? null : Math.round(((taxable - actCost) / taxable) * 1000) / 10,
  };
}
