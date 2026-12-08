import { test } from "node:test";
import assert from "node:assert/strict";
import { calculate, poTotals, validateInputs } from "../lib/pricing.js";

test("basic bouquet order", () => {
  // 10 bouquets @ $85; flowers $22 + 10% waste, packaging $4, labour $12, delivery $25 per order
  const r = calculate({ qty: 10, unit_price: 85, flower_cost: 22, wastage_pct: 10, packaging_cost: 4, labour_cost: 12, delivery_cost: 25 });
  assert.equal(r.revenue, 850);
  assert.equal(r.unitCost, 40.2);            // 24.2 + 4 + 12
  assert.equal(r.cogs, 427);                 // 402 + 25
  assert.equal(r.grossProfit, 423);
  assert.equal(r.marginPct, 49.8);
  assert.equal(r.profitPerUnit, 42.3);
  assert.equal(r.breakEvenPrice, 42.7);      // 427 / 10
  assert.equal(r.wastageCost, 22);
  assert.deepEqual(r.errors, []);
});

test("recommended price hits the target margin", () => {
  const r = calculate({ qty: 4, unit_price: 50, flower_cost: 20 }, { targetMarginPct: 60 });
  // cogs 80 → revenue needed 200 → $50/unit
  assert.equal(r.recommendedPrice, 50);
  const again = calculate({ qty: 4, unit_price: r.recommendedPrice, flower_cost: 20 });
  assert.equal(again.marginPct, 60);
});

test("percentage discount is accounted for in break-even and recommended price", () => {
  const r = calculate({ qty: 10, unit_price: 100, flower_cost: 30, discount_pct: 20 }, { targetMarginPct: 50 });
  assert.equal(r.revenue, 800);
  assert.equal(r.breakEvenPrice, 37.5);      // 300 / (10 × 0.8)
  assert.equal(r.recommendedPrice, 75);      // 600 / (10 × 0.8)
});

test("zero quantity does not divide by zero", () => {
  const r = calculate({ qty: 0, unit_price: 85, flower_cost: 22, delivery_cost: 25 });
  assert.equal(r.revenue, 0);
  assert.equal(r.profitPerUnit, null);
  assert.equal(r.breakEvenPrice, null);
  assert.equal(r.marginPct, null);
  assert.equal(r.grossProfit, -25);
  assert.ok(r.warnings.some((w) => w.level === "info"));
});

test("negative margin is flagged as a loss, not hidden", () => {
  const r = calculate({ qty: 5, unit_price: 20, flower_cost: 25 });
  assert.equal(r.grossProfit, -25);
  assert.ok(r.marginPct < 0);
  assert.ok(r.warnings.some((w) => w.level === "danger"));
});

test("margin below guideline warns but still calculates", () => {
  const r = calculate({ qty: 1, unit_price: 100, flower_cost: 80 }, { warnMarginPct: 30 });
  assert.equal(r.marginPct, 20);
  assert.ok(r.warnings.some((w) => w.level === "warn"));
});

test("invalid and negative inputs are rejected with messages", () => {
  const { errors, values } = validateInputs({ qty: "abc", unit_price: -5, discount_pct: 150 });
  assert.ok(errors.some((e) => e.includes("Quantity")));
  assert.ok(errors.some((e) => e.includes("negative")));
  assert.ok(errors.some((e) => e.includes("Discount")));
  assert.equal(values.qty, 0);
  assert.equal(values.unit_price, 0);
});

test("100% discount gives no revenue and no recommended price", () => {
  const r = calculate({ qty: 2, unit_price: 50, flower_cost: 10, discount_pct: 100 });
  assert.equal(r.revenue, 0);
  assert.equal(r.recommendedPrice, null);
});

test("volume discount tiers show the effect on profit", () => {
  const r = calculate({ qty: 10, unit_price: 60, flower_cost: 20, labour_cost: 10 }, { tiers: [{ min_qty: 25, discount_pct: 10 }, { min_qty: 50, discount_pct: 15 }] });
  assert.equal(r.volume.length, 2);
  assert.equal(r.volume[0].qty, 25);
  assert.equal(r.volume[0].revenue, 1350);   // 25 × 60 × 0.9
  assert.equal(r.volume[0].grossProfit, 600); // 1350 − 750
  assert.ok(r.volume[1].marginPct < r.volume[0].marginPct);
});

test("PO totals: tax on goods + delivery, profit on pre-tax revenue", () => {
  const t = poTotals({ items: [{ qty: 12, unit_price: 45, discount_pct: 10 }, { qty: 2, unit_price: 120 }], delivery_cost: 30, tax_rate: 13, est_direct_costs: 400, actual_direct_costs: 430 });
  assert.equal(t.subtotal, 726);   // 486 + 240
  assert.equal(t.revenue, 756);
  assert.equal(t.tax, 98.28);
  assert.equal(t.total, 854.28);
  assert.equal(t.estGrossProfit, 356);
  assert.equal(t.actualGrossProfit, 326);
});

test("PO with no actual costs yet keeps actual profit null (estimate ≠ actual)", () => {
  const t = poTotals({ items: [{ qty: 1, unit_price: 100 }], est_direct_costs: 40 });
  assert.equal(t.actualGrossProfit, null);
  assert.equal(t.estGrossProfit, 60);
});
