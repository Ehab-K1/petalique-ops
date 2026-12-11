/*
 * Reports data. Every figure is defined once here and used by the report
 * pages, the CSV exports and the tests, so the numbers always agree.
 *
 *   Sales      orders delivered or picked up, by their delivery date
 *   Booked     every order that isn't cancelled, by delivery date (includes upcoming)
 *   Collected  payments received, by the date received
 *   Spent      expenses, by expense date (as entered, HST included)
 *   Cost of goods  the Flowers & stems and Materials & supplies expense categories
 */
import { invoiceTotals } from "./db";
import { bucketsFor, bucketKey, monthsIn, pctChange, fmtDay } from "./periods";
import { addDays } from "./dates";

export const COGS = ["flowers", "materials"];
export const EXPENSE_LABELS = {
  flowers: "Flowers & stems",
  materials: "Materials & supplies",
  services: "Services & subscriptions",
  legal: "Legal & professional",
  payroll: "Payroll & people",
  delivery: "Delivery & fuel",
  marketing: "Marketing & ads",
  rent: "Rent & utilities",
  other: "Other",
};
export const METHOD_LABELS = { cash: "Cash", e_transfer: "E-transfer", card: "Card", paypal: "PayPal", shopify: "Online store", other: "Other" };
export const SOURCE_LABELS = { staff: "Taken by the team", webform: "Online order form", invoice: "From an invoice", crm: "Sales pipeline", po: "Purchase order" };
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PLURAL_DAYS = { Mon: "Mondays", Tue: "Tuesdays", Wed: "Wednesdays", Thu: "Thursdays", Fri: "Fridays", Sat: "Saturdays", Sun: "Sundays" };
const DONE = ["delivered", "picked_up"];

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const titleCase = (s) => String(s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/* ---------------- headline totals ---------------- */

export async function totals(sql, { from, to }) {
  const [s, b, p, e, c] = await Promise.all([
    sql`SELECT COALESCE(SUM(total),0)::float8 AS sales, COUNT(*)::int AS orders
        FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up')
        AND delivery_date >= ${from} AND delivery_date < ${to}`,
    sql`SELECT COALESCE(SUM(total),0)::float8 AS booked, COUNT(*)::int AS orders
        FROM orders WHERE deleted_at IS NULL AND status <> 'cancelled'
        AND delivery_date >= ${from} AND delivery_date < ${to}`,
    sql`SELECT COALESCE(SUM(amount),0)::float8 AS collected, COUNT(*)::int AS n
        FROM payments WHERE deleted_at IS NULL AND paid_date >= ${from} AND paid_date < ${to}`,
    sql`SELECT COALESCE(SUM(amount),0)::float8 AS spent,
          COALESCE(SUM(amount) FILTER (WHERE category IN ('flowers','materials')),0)::float8 AS cogs,
          COUNT(*)::int AS n
        FROM expenses WHERE deleted_at IS NULL AND expense_date >= ${from} AND expense_date < ${to}`,
    sql`WITH firsts AS (
          SELECT customer_id, MIN(delivery_date) AS first_date FROM orders
          WHERE deleted_at IS NULL AND status <> 'cancelled' AND customer_id IS NOT NULL GROUP BY customer_id
        ), active AS (
          SELECT DISTINCT customer_id FROM orders
          WHERE deleted_at IS NULL AND status <> 'cancelled' AND customer_id IS NOT NULL
            AND delivery_date >= ${from} AND delivery_date < ${to}
        )
        SELECT (SELECT COUNT(*) FROM active)::int AS active,
               (SELECT COUNT(*) FROM firsts WHERE first_date >= ${from} AND first_date < ${to})::int AS new_customers`,
  ]);
  const sales = n(s[0].sales);
  const spent = n(e[0].spent);
  const active = c[0].active;
  const newCustomers = c[0].new_customers;
  return {
    sales,
    orders: s[0].orders,
    aov: s[0].orders ? sales / s[0].orders : 0,
    booked: n(b[0].booked),
    bookedOrders: b[0].orders,
    collected: n(p[0].collected),
    payments: p[0].n,
    spent,
    cogs: n(e[0].cogs),
    expenses: e[0].n,
    profit: sales - spent,
    margin: sales > 0 ? ((sales - spent) / sales) * 100 : null,
    active,
    newCustomers,
    returning: Math.max(0, active - newCustomers),
  };
}

/* daily rows -> chart buckets */
function intoBuckets(p, rows, fields) {
  const buckets = bucketsFor(p).map((b) => ({ ...b, ...Object.fromEntries(fields.map((f) => [f, 0])) }));
  const idx = Object.fromEntries(buckets.map((b, i) => [b.key, i]));
  for (const r of rows) {
    const i = idx[bucketKey(r.d, p.granularity)];
    if (i === undefined) continue;
    for (const f of fields) buckets[i][f] += n(r[f]);
  }
  return buckets;
}

export async function salesSeries(sql, p) {
  const rows = await sql`SELECT delivery_date::text AS d, SUM(total)::float8 AS sales, COUNT(*)::int AS orders
    FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up')
    AND delivery_date >= ${p.from} AND delivery_date < ${p.to} GROUP BY 1`;
  return intoBuckets(p, rows, ["sales", "orders"]);
}

/* the comparison period laid over the current period's buckets, position by position */
export async function compareSeries(sql, p, c) {
  if (!c) return null;
  const to = c.fullTo || c.to;
  const shifted = { ...p, from: c.from, to, days: Math.round((Date.parse(to) - Date.parse(c.from)) / 86400000) };
  const rows = await salesSeries(sql, shifted);
  return rows.map((b) => b.sales);
}

export async function cashSeries(sql, p) {
  const [inRows, outRows] = await Promise.all([
    sql`SELECT paid_date::text AS d, SUM(amount)::float8 AS cash_in FROM payments
        WHERE deleted_at IS NULL AND paid_date >= ${p.from} AND paid_date < ${p.to} GROUP BY 1`,
    sql`SELECT expense_date::text AS d, SUM(amount)::float8 AS cash_out FROM expenses
        WHERE deleted_at IS NULL AND expense_date >= ${p.from} AND expense_date < ${p.to} GROUP BY 1`,
  ]);
  return intoBuckets(p, [...inRows, ...outRows], ["cash_in", "cash_out"]);
}

/* ---------------- breakdowns ---------------- */

export async function byProduct(sql, { from, to }) {
  return sql`SELECT COALESCE(NULLIF(trim(pr.product), ''), 'Custom / not specified') AS label,
      COUNT(*)::int AS orders, COALESCE(SUM(o.total),0)::float8 AS sales
    FROM orders o
    LEFT JOIN LATERAL unnest(string_to_array(COALESCE(NULLIF(o.product_types, ''), 'Custom / not specified'), ', ')) AS pr(product) ON true
    WHERE o.deleted_at IS NULL AND o.status IN ('delivered','picked_up')
      AND o.delivery_date >= ${from} AND o.delivery_date < ${to}
    GROUP BY 1 ORDER BY sales DESC LIMIT 20`;
}

export async function groupedSales(sql, { from, to }, field) {
  let rows;
  if (field === "order_type") {
    rows = await sql`SELECT COALESCE(NULLIF(order_type,''),'other') AS key, COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS sales
      FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= ${from} AND delivery_date < ${to}
      GROUP BY 1 ORDER BY sales DESC`;
  } else if (field === "occasion") {
    rows = await sql`SELECT COALESCE(NULLIF(trim(occasion),''),'Not given') AS key, COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS sales
      FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= ${from} AND delivery_date < ${to}
      GROUP BY 1 ORDER BY sales DESC LIMIT 12`;
  } else if (field === "source") {
    rows = await sql`SELECT COALESCE(NULLIF(source,''),'staff') AS key, COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS sales
      FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= ${from} AND delivery_date < ${to}
      GROUP BY 1 ORDER BY sales DESC`;
  } else if (field === "fulfillment") {
    rows = await sql`SELECT COALESCE(fulfillment_type,'delivery') AS key, COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS sales
      FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= ${from} AND delivery_date < ${to}
      GROUP BY 1 ORDER BY orders DESC`;
  } else {
    rows = [];
  }
  const label = (k) => {
    if (field === "source") return SOURCE_LABELS[k] || titleCase(k);
    if (field === "fulfillment") return k === "pickup" ? "Pickup" : "Delivery";
    if (field === "order_type") return titleCase(k);
    return k;
  };
  return rows.map((r) => ({ key: r.key, label: label(r.key), orders: r.orders, sales: n(r.sales) }));
}

/* attach last period's numbers and the change to a breakdown */
export function withCompare(cur, prev, keyField = "label") {
  const map = Object.fromEntries((prev || []).map((r) => [r[keyField], r]));
  return cur.map((r) => {
    const p = map[r[keyField]];
    return { ...r, prevSales: p ? n(p.sales) : 0, change: pctChange(r.sales, p ? p.sales : 0) };
  });
}

export async function byWeekday(sql, { from, to }) {
  const rows = await sql`SELECT EXTRACT(ISODOW FROM delivery_date)::int AS dow, COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS sales
    FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= ${from} AND delivery_date < ${to}
    GROUP BY 1`;
  const out = WEEKDAYS.map((label, i) => ({ label, orders: 0, sales: 0, dow: i + 1 }));
  for (const r of rows) {
    const d = out[r.dow - 1];
    if (d) { d.orders = r.orders; d.sales = n(r.sales); }
  }
  return out;
}

export async function leadTimes(sql, { from, to }) {
  const rows = await sql`SELECT (delivery_date - (created_at AT TIME ZONE 'America/Toronto')::date)::int AS days, total::float8 AS total
    FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= ${from} AND delivery_date < ${to}`;
  const bands = [
    { label: "Same day", min: -9999, max: 0 },
    { label: "1–3 days ahead", min: 1, max: 3 },
    { label: "4–14 days ahead", min: 4, max: 14 },
    { label: "2–8 weeks ahead", min: 15, max: 60 },
    { label: "More than 2 months", min: 61, max: 99999 },
  ].map((b) => ({ ...b, orders: 0, sales: 0 }));
  for (const r of rows) {
    const b = bands.find((x) => r.days >= x.min && r.days <= x.max);
    if (b) { b.orders += 1; b.sales += n(r.total); }
  }
  return bands.map(({ label, orders, sales }) => ({ label, orders, sales }));
}

export async function quoteStats(sql, { from, to }) {
  const rows = await sql`SELECT id, status, order_id, items, tax_rate, discount, issue_date::text AS issue_date, due_date::text AS due_date
    FROM invoices WHERE deleted_at IS NULL AND kind = 'quote' AND issue_date >= ${from} AND issue_date < ${to}`;
  let sent = 0;
  let won = 0;
  let lost = 0;
  let open = 0;
  let value = 0;
  let wonValue = 0;
  for (const q of rows) {
    if (q.status === "draft" || q.status === "void") continue;
    const t = invoiceTotals(q).total;
    sent += 1;
    value += t;
    if (q.status === "accepted" || q.order_id) { won += 1; wonValue += t; }
    else if (q.status === "declined" || q.status === "expired") lost += 1;
    else open += 1;
  }
  const decided = won + lost;
  return { sent, won, lost, open, value, wonValue, winRate: decided ? (won / decided) * 100 : null };
}

/* ---------------- customers ---------------- */

export async function customerReport(sql, p) {
  const [top, mix, history] = await Promise.all([
    sql`SELECT c.id, COALESCE(c.name, o.customer_name) AS name, c.type,
          COUNT(o.id)::int AS orders, COALESCE(SUM(o.total),0)::float8 AS sales, MAX(o.delivery_date)::text AS last_order
        FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
        WHERE o.deleted_at IS NULL AND o.status IN ('delivered','picked_up')
          AND o.delivery_date >= ${p.from} AND o.delivery_date < ${p.to}
        GROUP BY c.id, COALESCE(c.name, o.customer_name), c.type
        ORDER BY sales DESC LIMIT 15`,
    sql`SELECT COALESCE(NULLIF(c.type,''),'retail') AS key, COUNT(DISTINCT o.customer_id)::int AS customers,
          COUNT(o.id)::int AS orders, COALESCE(SUM(o.total),0)::float8 AS sales
        FROM orders o JOIN customers c ON c.id = o.customer_id
        WHERE o.deleted_at IS NULL AND o.status IN ('delivered','picked_up')
          AND o.delivery_date >= ${p.from} AND o.delivery_date < ${p.to}
        GROUP BY 1 ORDER BY sales DESC`,
    sql`SELECT o.customer_id AS id, c.name, c.phone, c.email,
          array_agg(o.delivery_date::text ORDER BY o.delivery_date) AS dates,
          COALESCE(SUM(o.total),0)::float8 AS lifetime
        FROM orders o JOIN customers c ON c.id = o.customer_id AND c.deleted_at IS NULL
        WHERE o.deleted_at IS NULL AND o.status IN ('delivered','picked_up') AND o.delivery_date < ${p.today}
        GROUP BY o.customer_id, c.name, c.phone, c.email`,
  ]);
  const lifetime = Object.fromEntries(history.map((h) => [h.id, n(h.lifetime)]));
  // how often repeat customers come back, and who has gone quiet
  const gaps = [];
  const lapsed = [];
  for (const h of history) {
    const dates = h.dates || [];
    if (dates.length >= 2) {
      const span = (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86400000;
      const avgGap = span / (dates.length - 1);
      gaps.push(avgGap);
      const last = dates[dates.length - 1];
      const since = (Date.parse(p.today) - Date.parse(last)) / 86400000;
      const due = Math.max(60, avgGap * 1.5);
      if (since > due) {
        lapsed.push({ id: h.id, name: h.name, phone: h.phone, email: h.email, orders: dates.length, lifetime: n(h.lifetime), last, daysSince: Math.round(since), usualGap: Math.round(avgGap) });
      }
    }
  }
  lapsed.sort((a, b) => b.lifetime - a.lifetime);
  const buyers = history.length;
  const repeaters = history.filter((h) => (h.dates || []).length >= 2).length;
  return {
    top: top.map((t) => ({ ...t, sales: n(t.sales), lifetime: t.id ? lifetime[t.id] || 0 : 0 })),
    mix: mix.map((m) => ({ ...m, label: titleCase(m.key), sales: n(m.sales) })),
    lapsed: lapsed.slice(0, 15),
    lapsedTotal: lapsed.length,
    buyers,
    repeatShare: buyers ? (repeaters / buyers) * 100 : null,
    avgLifetime: buyers ? history.reduce((s, h) => s + n(h.lifetime), 0) / buyers : 0,
    avgGap: gaps.length ? gaps.reduce((s, g) => s + g, 0) / gaps.length : null,
  };
}

/* ---------------- operations ---------------- */

export async function operations(sql, p) {
  const [ful, pipeline, workload, stems, waste] = await Promise.all([
    sql`SELECT COUNT(*)::int AS fulfilled,
          COUNT(*) FILTER (WHERE fulfilled_at IS NOT NULL)::int AS timed,
          COUNT(*) FILTER (WHERE fulfilled_at IS NOT NULL AND (fulfilled_at AT TIME ZONE 'America/Toronto')::date <= delivery_date)::int AS on_time,
          COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM media m WHERE m.entity = 'order' AND m.entity_id = orders.id AND m.kind = 'delivery' AND m.deleted_at IS NULL))::int AS with_proof,
          COUNT(*) FILTER (WHERE fulfillment_type = 'pickup')::int AS pickups
        FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up')
          AND delivery_date >= ${p.from} AND delivery_date < ${p.to}`,
    sql`SELECT status, COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS value FROM orders
        WHERE deleted_at IS NULL AND status NOT IN ('delivered','picked_up','cancelled')
        GROUP BY status`,
    sql`SELECT COALESCE(u.name, 'Unassigned') AS label, COUNT(*)::int AS orders, COALESCE(SUM(o.total),0)::float8 AS sales
        FROM orders o LEFT JOIN users u ON u.id = o.assigned_user_id
        WHERE o.deleted_at IS NULL AND o.status IN ('delivered','picked_up')
          AND o.delivery_date >= ${p.from} AND o.delivery_date < ${p.to}
        GROUP BY 1 ORDER BY orders DESC`,
    sql`SELECT COALESCE(SUM(initial_quantity),0)::int AS received,
          COALESCE(SUM(initial_quantity * COALESCE(unit_cost,0)),0)::float8 AS cost,
          COALESCE(SUM(quantity) FILTER (WHERE status = 'waste'),0)::int AS wasted,
          COALESCE(SUM(quantity * COALESCE(unit_cost,0)) FILTER (WHERE status = 'waste'),0)::float8 AS waste_cost,
          COUNT(*)::int AS batches
        FROM inventory_batches WHERE intake_date >= ${p.from} AND intake_date < ${p.to}`,
    sql`SELECT variety AS label, SUM(quantity)::int AS stems, COALESCE(SUM(quantity * COALESCE(unit_cost,0)),0)::float8 AS cost
        FROM inventory_batches WHERE status = 'waste' AND intake_date >= ${p.from} AND intake_date < ${p.to}
        GROUP BY variety ORDER BY stems DESC LIMIT 8`,
  ]);
  const f = ful[0];
  const s = stems[0];
  const order = ["pending", "confirmed", "prepping", "out_for_delivery", "ready_for_pickup"];
  return {
    fulfilled: f.fulfilled,
    pickups: f.pickups,
    deliveries: f.fulfilled - f.pickups,
    onTimeRate: f.timed ? (f.on_time / f.timed) * 100 : null,
    timed: f.timed,
    proofRate: f.fulfilled ? (f.with_proof / f.fulfilled) * 100 : null,
    withProof: f.with_proof,
    pipeline: pipeline.map((x) => ({ ...x, value: n(x.value) })).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status)),
    workload: workload.map((w) => ({ ...w, sales: n(w.sales) })),
    stems: { received: s.received, cost: n(s.cost), wasted: s.wasted, wasteCost: n(s.waste_cost), batches: s.batches, wasteRate: s.received ? (s.wasted / s.received) * 100 : null },
    waste: waste.map((w) => ({ ...w, cost: n(w.cost) })),
  };
}

/* ---------------- money ---------------- */

export async function profitAndLoss(sql, p, basis = "accrual") {
  const months = monthsIn(p);
  const [income, costs] = await Promise.all([
    basis === "cash"
      ? sql`SELECT COALESCE(NULLIF(method,''),'other') AS key, to_char(paid_date, 'YYYY-MM') AS m, SUM(amount)::float8 AS v
          FROM payments WHERE deleted_at IS NULL AND paid_date >= ${p.from} AND paid_date < ${p.to} GROUP BY 1, 2`
      : sql`SELECT COALESCE(NULLIF(order_type,''),'other') AS key, to_char(delivery_date, 'YYYY-MM') AS m, SUM(total)::float8 AS v
          FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up')
          AND delivery_date >= ${p.from} AND delivery_date < ${p.to} GROUP BY 1, 2`,
    sql`SELECT category AS key, to_char(expense_date, 'YYYY-MM') AS m, SUM(amount)::float8 AS v
        FROM expenses WHERE deleted_at IS NULL AND expense_date >= ${p.from} AND expense_date < ${p.to} GROUP BY 1, 2`,
  ]);
  const line = (key, label, rows) => {
    const byMonth = Object.fromEntries(months.map((m) => [m.key, 0]));
    let total = 0;
    for (const r of rows) {
      if (r.key !== key) continue;
      byMonth[r.m] = (byMonth[r.m] || 0) + n(r.v);
      total += n(r.v);
    }
    return { key, label, byMonth, total };
  };
  const sum = (lines, label) => {
    const byMonth = Object.fromEntries(months.map((m) => [m.key, lines.reduce((s, l) => s + (l.byMonth[m.key] || 0), 0)]));
    return { label, byMonth, total: lines.reduce((s, l) => s + l.total, 0) };
  };
  const incomeKeys = [...new Set(income.map((r) => r.key))];
  const incomeLines = incomeKeys
    .map((k) => line(k, basis === "cash" ? METHOD_LABELS[k] || titleCase(k) : titleCase(k), income))
    .sort((a, b) => b.total - a.total);
  const costKeys = [...new Set(costs.map((r) => r.key))];
  const cogsLines = COGS.filter((k) => costKeys.includes(k)).map((k) => line(k, EXPENSE_LABELS[k], costs));
  const opexLines = costKeys.filter((k) => !COGS.includes(k))
    .map((k) => line(k, EXPENSE_LABELS[k] || titleCase(k), costs))
    .sort((a, b) => b.total - a.total);
  const totalIncome = sum(incomeLines, basis === "cash" ? "Total money in" : "Total sales");
  const totalCogs = sum(cogsLines, "Total cost of goods");
  const gross = {
    label: "Gross profit",
    byMonth: Object.fromEntries(months.map((m) => [m.key, totalIncome.byMonth[m.key] - totalCogs.byMonth[m.key]])),
    total: totalIncome.total - totalCogs.total,
  };
  const totalOpex = sum(opexLines, "Total running costs");
  const net = {
    label: "Net profit",
    byMonth: Object.fromEntries(months.map((m) => [m.key, gross.byMonth[m.key] - totalOpex.byMonth[m.key]])),
    total: gross.total - totalOpex.total,
  };
  return {
    basis,
    months,
    incomeLines,
    totalIncome,
    cogsLines,
    totalCogs,
    gross,
    grossMargin: totalIncome.total > 0 ? (gross.total / totalIncome.total) * 100 : null,
    cogsShare: totalIncome.total > 0 ? (totalCogs.total / totalIncome.total) * 100 : null,
    opexLines,
    totalOpex,
    net,
    netMargin: totalIncome.total > 0 ? (net.total / totalIncome.total) * 100 : null,
  };
}

export async function receivables(sql, today) {
  const [open, unpaidOrders] = await Promise.all([
    sql`SELECT i.*, COALESCE(pp.paid, 0)::float8 AS paid
        FROM invoices i
        LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM payments WHERE deleted_at IS NULL GROUP BY invoice_id) pp ON pp.invoice_id = i.id
        WHERE i.deleted_at IS NULL AND i.kind = 'invoice' AND i.status NOT IN ('paid','void','draft')`,
    sql`SELECT o.id, o.customer_name, o.customer_id, o.delivery_date::text AS delivery_date, o.status, o.total::float8 AS total,
          COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.deleted_at IS NULL AND (p.order_id = o.id
            OR p.invoice_id IN (SELECT id FROM invoices WHERE order_id = o.id AND deleted_at IS NULL))), 0)::float8 AS paid,
          EXISTS (SELECT 1 FROM invoices i WHERE i.order_id = o.id AND i.deleted_at IS NULL AND i.kind = 'invoice' AND i.status NOT IN ('void','draft')) AS invoiced
        FROM orders o
        WHERE o.deleted_at IS NULL AND o.status <> 'cancelled' AND o.payment_status <> 'paid' AND o.total > 0`,
  ]);
  const buckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90p: 0 };
  const rows = [];
  for (const inv of open) {
    const t = invoiceTotals(inv);
    const bal = Math.max(0, t.total - n(inv.paid));
    if (bal <= 0.005) continue;
    const due = inv.due_date ? (inv.due_date instanceof Date ? inv.due_date.toISOString().slice(0, 10) : String(inv.due_date).slice(0, 10)) : null;
    let late = 0;
    let bucket = "current";
    if (due && due < today) {
      late = Math.round((Date.parse(today) - Date.parse(due)) / 86400000);
      bucket = late <= 30 ? "d1_30" : late <= 60 ? "d31_60" : late <= 90 ? "d61_90" : "d90p";
    }
    buckets[bucket] += bal;
    rows.push({ id: inv.id, number: inv.number, token: inv.token, customer: inv.customer_name, customer_id: inv.customer_id, total: t.total, paid: n(inv.paid), balance: bal, due, late });
  }
  rows.sort((a, b) => b.late - a.late || b.balance - a.balance);
  const orders = unpaidOrders
    .filter((o) => !o.invoiced)
    .map((o) => ({ ...o, balance: Math.max(0, n(o.total) - n(o.paid)), done: DONE.includes(o.status) }))
    .filter((o) => o.balance > 0.005)
    .sort((a, b) => (a.delivery_date < b.delivery_date ? -1 : 1));
  return {
    buckets,
    invoices: rows,
    invoiceTotal: rows.reduce((s, r) => s + r.balance, 0),
    overdue: rows.filter((r) => r.late > 0).reduce((s, r) => s + r.balance, 0),
    orders,
    ordersDue: orders.filter((o) => o.done).reduce((s, o) => s + o.balance, 0),
    ordersUpcoming: orders.filter((o) => !o.done).reduce((s, o) => s + o.balance, 0),
  };
}

export async function cashFlow(sql, p) {
  const [series, methods, recurring, ar] = await Promise.all([
    cashSeries(sql, p),
    sql`SELECT COALESCE(NULLIF(method,''),'other') AS key, COUNT(*)::int AS n, SUM(amount)::float8 AS total
        FROM payments WHERE deleted_at IS NULL AND paid_date >= ${p.from} AND paid_date < ${p.to} GROUP BY 1 ORDER BY total DESC`,
    sql`SELECT COALESCE(SUM(amount),0)::float8 AS s FROM expenses
        WHERE deleted_at IS NULL AND recurring = true AND expense_date >= ${addDays(p.today, -90)} AND expense_date <= ${p.today}`,
    receivables(sql, p.today),
  ]);
  const cashIn = series.reduce((s, b) => s + b.cash_in, 0);
  const cashOut = series.reduce((s, b) => s + b.cash_out, 0);
  const horizon = addDays(p.today, 30);
  const expectedIn = ar.invoices.filter((r) => !r.due || r.due <= horizon).reduce((s, r) => s + r.balance, 0)
    + ar.orders.filter((o) => o.delivery_date <= horizon).reduce((s, o) => s + o.balance, 0);
  const expectedOut = n(recurring[0].s) / 3;
  return {
    series,
    cashIn,
    cashOut,
    net: cashIn - cashOut,
    methods: methods.map((m) => ({ ...m, label: METHOD_LABELS[m.key] || titleCase(m.key), total: n(m.total) })),
    ar,
    next30: { expectedIn, expectedOut, net: expectedIn - expectedOut },
  };
}

export async function hstReport(sql, p) {
  const [invoices, uninvoiced, expenses] = await Promise.all([
    sql`SELECT id, number, customer_name, items, tax_rate, discount, issue_date::text AS issue_date, status
        FROM invoices WHERE deleted_at IS NULL AND kind = 'invoice' AND status NOT IN ('void','draft')
        AND issue_date >= ${p.from} AND issue_date < ${p.to} ORDER BY issue_date, id`,
    sql`SELECT COUNT(*)::int AS orders, COALESCE(SUM(o.total),0)::float8 AS sales FROM orders o
        WHERE o.deleted_at IS NULL AND o.status IN ('delivered','picked_up') AND o.source <> 'shopify'
          AND o.delivery_date >= ${p.from} AND o.delivery_date < ${p.to}
          AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.order_id = o.id AND i.deleted_at IS NULL AND i.kind = 'invoice' AND i.status NOT IN ('void','draft'))`,
    sql`SELECT e.id, e.expense_date::text AS expense_date, e.vendor, e.description, e.category, e.amount::float8 AS amount,
          e.tax_amount::float8 AS tax_amount,
          EXISTS (SELECT 1 FROM media m WHERE m.entity = 'expense' AND m.entity_id = e.id AND m.deleted_at IS NULL) AS has_receipt
        FROM expenses e WHERE e.deleted_at IS NULL AND e.expense_date >= ${p.from} AND e.expense_date < ${p.to}
        ORDER BY e.expense_date, e.id`,
  ]);
  const inv = invoices.map((i) => {
    const t = invoiceTotals(i);
    return { id: i.id, number: i.number, customer: i.customer_name, date: i.issue_date, net: r2(t.subtotal - t.discount), tax: r2(t.tax), total: r2(t.total), rate: n(i.tax_rate) };
  });
  // orders from the online store: the store worked out the tax at checkout (after any refunds)
  let store = { orders: 0, net: 0, tax: 0 };
  if (globalThis.__pfSchemaReady8) {
    try {
      const [st] = await sql`SELECT COUNT(*)::int AS orders,
          COALESCE(SUM((ext_data->>'net')::numeric), 0)::float8 AS net,
          COALESCE(SUM((ext_data->>'tax')::numeric), 0)::float8 AS tax
        FROM orders WHERE deleted_at IS NULL AND source = 'shopify' AND status <> 'cancelled'
          AND COALESCE((ext_data->>'test')::boolean, false) = false
          AND (created_at AT TIME ZONE 'America/Toronto')::date >= ${p.from}::date
          AND (created_at AT TIME ZONE 'America/Toronto')::date < ${p.to}::date`;
      store = { orders: st?.orders || 0, net: r2(n(st?.net)), tax: r2(n(st?.tax)) };
    } catch { /* columns arrive with v8 */ }
  }
  const exp = expenses.map((e) => ({ ...e, amount: n(e.amount), tax_amount: e.tax_amount == null ? null : n(e.tax_amount) }));
  const collected = inv.reduce((s, i) => s + i.tax, 0) + store.tax;
  const itc = exp.reduce((s, e) => s + (e.tax_amount || 0), 0);
  const noTax = exp.filter((e) => e.tax_amount == null);
  const claimedNoReceipt = exp.filter((e) => (e.tax_amount || 0) > 0 && !e.has_receipt);
  return {
    invoices: inv,
    expenses: exp,
    salesInvoiced: inv.reduce((s, i) => s + i.net, 0) + store.net,
    store,
    collected,
    itc,
    net: collected - itc,
    uninvoiced: { orders: uninvoiced[0].orders, sales: n(uninvoiced[0].sales) },
    noTax: { count: noTax.length, total: noTax.reduce((s, e) => s + e.amount, 0) },
    claimedNoReceipt: { count: claimedNoReceipt.length, tax: claimedNoReceipt.reduce((s, e) => s + (e.tax_amount || 0), 0) },
  };
}

/* ---------------- team ---------------- */

export async function teamReport(sql, p) {
  const [users, sold, deals, acts, tasks, quotes] = await Promise.all([
    sql`SELECT id, name, role, COALESCE(commission_pct, 0)::float8 AS commission_pct, COALESCE(active, true) AS active FROM users ORDER BY name`,
    sql`SELECT assigned_user_id AS uid, COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS sales
        FROM orders WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND assigned_user_id IS NOT NULL
          AND delivery_date >= ${p.from} AND delivery_date < ${p.to} GROUP BY 1`,
    sql`SELECT owner_id AS uid, COUNT(*)::int AS won, COALESCE(SUM(value),0)::float8 AS won_value
        FROM opportunities WHERE deleted_at IS NULL AND status = 'won' AND owner_id IS NOT NULL
          AND (won_at AT TIME ZONE 'America/Toronto')::date >= ${p.from} AND (won_at AT TIME ZONE 'America/Toronto')::date < ${p.to} GROUP BY 1`,
    sql`SELECT owner_id AS uid, COUNT(*)::int AS touches FROM sales_activities
        WHERE deleted_at IS NULL AND owner_id IS NOT NULL
          AND (occurred_at AT TIME ZONE 'America/Toronto')::date >= ${p.from} AND (occurred_at AT TIME ZONE 'America/Toronto')::date < ${p.to} GROUP BY 1`,
    sql`SELECT assignee_id AS uid, COUNT(*)::int AS done FROM tasks
        WHERE deleted_at IS NULL AND status = 'done' AND assignee_id IS NOT NULL AND completed_at IS NOT NULL
          AND (completed_at AT TIME ZONE 'America/Toronto')::date >= ${p.from} AND (completed_at AT TIME ZONE 'America/Toronto')::date < ${p.to} GROUP BY 1`,
    sql`SELECT user_id AS uid, COUNT(*)::int AS docs FROM activity
        WHERE entity = 'invoice' AND action = 'created' AND user_id IS NOT NULL
          AND (created_at AT TIME ZONE 'America/Toronto')::date >= ${p.from} AND (created_at AT TIME ZONE 'America/Toronto')::date < ${p.to} GROUP BY 1`,
  ]);
  const idx = (rows) => Object.fromEntries(rows.map((r) => [r.uid, r]));
  const S = idx(sold), D = idx(deals), A = idx(acts), T = idx(tasks), Q = idx(quotes);
  const people = users.map((u) => {
    const sales = n(S[u.id]?.sales);
    return {
      id: u.id,
      name: u.name,
      role: u.role,
      active: u.active,
      orders: S[u.id]?.orders || 0,
      sales,
      aov: S[u.id]?.orders ? sales / S[u.id].orders : 0,
      commissionPct: n(u.commission_pct),
      commission: r2((sales * n(u.commission_pct)) / 100),
      won: D[u.id]?.won || 0,
      wonValue: n(D[u.id]?.won_value),
      touches: A[u.id]?.touches || 0,
      tasksDone: T[u.id]?.done || 0,
      docs: Q[u.id]?.docs || 0,
    };
  }).filter((x) => x.active || x.sales > 0 || x.touches > 0);
  people.sort((a, b) => b.sales - a.sales);
  const [un] = await sql`SELECT COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS sales FROM orders
    WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND assigned_user_id IS NULL
      AND delivery_date >= ${p.from} AND delivery_date < ${p.to}`;
  return {
    people,
    unassigned: { orders: un.orders, sales: n(un.sales) },
    commissionTotal: people.reduce((s, x) => s + x.commission, 0),
  };
}

/* ---------------- plain-language highlights ---------------- */

const money0 = (v) => "$" + Math.round(Math.abs(n(v))).toLocaleString("en-CA");
const pct0 = (v) => `${Math.round(Math.abs(v))}%`;

export function highlights({ cur, prev, compareLabel, products, prevProducts, weekdays, ar, quotes }) {
  const out = [];
  if (prev) {
    const ch = pctChange(cur.sales, prev.sales);
    if (cur.sales > 0 || prev.sales > 0) {
      if (ch === null) out.push(`Sales of ${money0(cur.sales)}, where ${compareLabel} had none.`);
      else if (Math.abs(ch) < 3) out.push(`Sales are level with ${compareLabel} at ${money0(cur.sales)}.`);
      else {
        // which product moved the most
        const prevMap = Object.fromEntries((prevProducts || []).map((r) => [r.label, n(r.sales)]));
        let mover = null;
        for (const r of products || []) {
          const d = n(r.sales) - (prevMap[r.label] || 0);
          if (!mover || Math.abs(d) > Math.abs(mover.d)) mover = { label: r.label, d };
        }
        const why = mover && Math.abs(mover.d) >= 50 && Math.sign(mover.d) === Math.sign(cur.sales - prev.sales)
          ? `, mostly ${mover.label} (${mover.d > 0 ? "+" : "−"}${money0(mover.d)})` : "";
        out.push(`Sales are ${ch > 0 ? "up" : "down"} ${pct0(ch)} on ${compareLabel}${why}.`);
      }
    }
    const ech = pctChange(cur.spent, prev.spent);
    if (cur.spent > 0 && ech !== null && Math.abs(ech) >= 10) {
      out.push(`Spending is ${ech > 0 ? "up" : "down"} ${pct0(ech)} on ${compareLabel} (${money0(cur.spent)} this time).`);
    }
  }
  const totalWeek = (weekdays || []).reduce((s, d) => s + d.sales, 0);
  const weekOrders = (weekdays || []).reduce((s, d) => s + d.orders, 0);
  if (totalWeek > 0 && weekOrders >= 15) {
    const best = [...weekdays].sort((a, b) => b.sales - a.sales)[0];
    const share = (best.sales / totalWeek) * 100;
    if (share >= 25) out.push(`${PLURAL_DAYS[best.label] || best.label} bring in ${pct0(share)} of sales.`);
  }
  if (ar && ar.overdue > 0.5) {
    const late = ar.invoices.filter((r) => r.late > 0);
    out.push(`${late.length} invoice${late.length === 1 ? " is" : "s are"} past due, ${money0(ar.overdue)} in all${late[0] ? ` — the oldest is ${late[0].customer}, ${late[0].late} days late` : ""}.`);
  }
  if (quotes && quotes.sent >= 3 && quotes.winRate !== null) {
    out.push(`${quotes.won} of ${quotes.won + quotes.lost} decided quotes turned into orders (${pct0(quotes.winRate)}).`);
  }
  if (cur.newCustomers > 0) {
    out.push(`${cur.newCustomers} new customer${cur.newCustomers === 1 ? "" : "s"} ordered for the first time${cur.returning ? `, alongside ${cur.returning} returning` : ""}.`);
  }
  return out.slice(0, 5);
}

export { fmtDay };

/* ---------------- one loader for pages and downloads ---------------- */

export const REPORT_VIEWS = [
  ["overview", "Overview", "reports.sales"],
  ["pnl", "Profit & loss", "reports.finance"],
  ["sales", "Sales", "reports.sales"],
  ["customers", "Customers", "reports.sales"],
  ["operations", "Operations", "reports.sales"],
  ["cash", "Cash flow", "reports.finance"],
  ["hst", "HST", "reports.finance"],
  ["team", "Team", "reports.team"],
];

export async function loadReport(sql, view, P, C, { basis = "accrual", finance = false } = {}) {
  switch (view) {
    case "pnl": {
      const [pl, prev] = await Promise.all([profitAndLoss(sql, P, basis), C ? profitAndLoss(sql, C, basis) : null]);
      return { pl, prev };
    }
    case "sales": {
      const [cur, prev, products, prevProducts, types, prevTypes, sources, prevSources, occasions, prevOcc, weekdays, lead, quotes] = await Promise.all([
        totals(sql, P), C ? totals(sql, C) : null,
        byProduct(sql, P), C ? byProduct(sql, C) : [],
        groupedSales(sql, P, "order_type"), C ? groupedSales(sql, C, "order_type") : [],
        groupedSales(sql, P, "source"), C ? groupedSales(sql, C, "source") : [],
        groupedSales(sql, P, "occasion"), C ? groupedSales(sql, C, "occasion") : [],
        byWeekday(sql, P), leadTimes(sql, P), quoteStats(sql, P),
      ]);
      const fix = (rows) => rows.map((r) => ({ ...r, sales: n(r.sales) }));
      return {
        cur, prev,
        products: C ? withCompare(fix(products), fix(prevProducts)) : fix(products),
        types: C ? withCompare(types, prevTypes) : types,
        sources: C ? withCompare(sources, prevSources) : sources,
        occasions: C ? withCompare(occasions, prevOcc) : occasions,
        weekdays, lead, quotes,
      };
    }
    case "customers": {
      const [cur, prev, c] = await Promise.all([totals(sql, P), C ? totals(sql, C) : null, customerReport(sql, P)]);
      return { cur, prev, c };
    }
    case "operations": {
      const [ops, weekdays] = await Promise.all([operations(sql, P), byWeekday(sql, P)]);
      return { ops, weekdays };
    }
    case "cash":
      return { flow: await cashFlow(sql, P) };
    case "hst":
      return { hst: await hstReport(sql, P) };
    case "team":
      return { team: await teamReport(sql, P) };
    default: {
      const [cur, prev, series, compareS, products, prevProducts, weekdays, spendRows, ar, quotes] = await Promise.all([
        totals(sql, P), C ? totals(sql, C) : null,
        salesSeries(sql, P), compareSeries(sql, P, C),
        byProduct(sql, P), C ? byProduct(sql, C) : [],
        byWeekday(sql, P),
        finance ? sql`SELECT category AS key, COUNT(*)::int AS n, SUM(amount)::float8 AS sales FROM expenses
          WHERE deleted_at IS NULL AND expense_date >= ${P.from} AND expense_date < ${P.to} GROUP BY 1 ORDER BY 3 DESC` : [],
        finance ? receivables(sql, P.today) : null,
        quoteStats(sql, P),
      ]);
      const fix = (rows) => rows.map((r) => ({ ...r, sales: n(r.sales) }));
      const productsC = C ? withCompare(fix(products), fix(prevProducts)) : fix(products);
      return {
        cur, prev, series, compareSeries: compareS, weekdays, ar, quotes,
        products: productsC,
        spend: spendRows.map((r) => ({ key: r.key, label: EXPENSE_LABELS[r.key] || titleCase(r.key), n: r.n, sales: n(r.sales) })),
        highlights: highlights({
          cur, prev, compareLabel: C ? (C.partial ? C.short : C.label) : null,
          products: fix(products), prevProducts: fix(prevProducts),
          weekdays, ar: finance ? ar : null, quotes,
        }).filter((h) => finance || !/^Spending|invoice/.test(h)),
      };
    }
  }
}

/* ---------------- downloads ---------------- */

export const REPORT_DOWNLOADS = {
  overview: [["series", "Sales over time"]],
  pnl: [["statement", "Profit and loss statement"]],
  sales: [["products", "Sales by product"], ["types", "Sales by type of order"], ["sources", "Where orders came from"], ["occasions", "Sales by occasion"], ["weekdays", "Busiest days"]],
  customers: [["top", "Top customers"], ["lapsed", "Customers gone quiet"]],
  operations: [["workload", "Who sent orders out"], ["waste", "Stems wasted"]],
  cash: [["flow", "Money in and out"], ["invoices", "Open invoices"], ["orders", "Unpaid orders"]],
  hst: [["hst_invoices", "HST charged, by invoice"], ["hst_expenses", "HST paid, by expense"]],
  team: [["commission", "Commission statement"]],
};

const c2 = (v) => (Number(v) || 0).toFixed(2);

/* Columns + rows for one download (used with toCSV) */
export function reportTable(view, section, d, P, C) {
  const breakdown = (rows, label) => ({
    columns: [
      { key: "label", label },
      { key: "orders", label: "Orders" },
      { key: "sales", label: `Sales (${P.label})` },
      ...(C ? [{ key: "prev", label: `Sales (${C.label})` }, { key: "change", label: "Change %" }] : []),
    ],
    rows: rows.map((r) => ({ label: r.label, orders: r.orders, sales: c2(r.sales), prev: c2(r.prevSales), change: r.change == null ? "" : r.change.toFixed(1) })),
  });
  switch (`${view}:${section}`) {
    case "overview:series":
      return {
        columns: [{ key: "period", label: "Period" }, { key: "orders", label: "Orders" }, { key: "sales", label: "Sales" }, ...(C ? [{ key: "prev", label: `Sales, ${C.label}` }] : [])],
        rows: d.series.map((b, i) => ({ period: b.long, orders: b.orders, sales: c2(b.sales), prev: d.compareSeries ? c2(d.compareSeries[i]) : "" })),
      };
    case "pnl:statement": {
      const { pl, prev } = d;
      const cols = [{ key: "line", label: "Line" }, ...pl.months.map((m) => ({ key: m.key, label: m.label })), { key: "total", label: "Total" }, ...(prev ? [{ key: "prev", label: C.label }] : [])];
      const rows = [];
      const push = (l, prevTotal, line = l.label) => rows.push({ line, ...Object.fromEntries(pl.months.map((m) => [m.key, c2(l.byMonth?.[m.key])])), total: c2(l.total), prev: prevTotal == null ? "" : c2(prevTotal) });
      const prevOf = (lines, key) => (prev ? (lines.find((x) => x.key === key)?.total || 0) : null);
      rows.push({ line: pl.basis === "cash" ? "MONEY IN" : "SALES" });
      pl.incomeLines.forEach((l) => push(l, prevOf(prev?.incomeLines || [], l.key)));
      push(pl.totalIncome, prev?.totalIncome.total);
      rows.push({ line: "COST OF GOODS" });
      pl.cogsLines.forEach((l) => push(l, prevOf(prev?.cogsLines || [], l.key)));
      push(pl.totalCogs, prev?.totalCogs.total);
      push(pl.gross, prev?.gross.total);
      rows.push({ line: "RUNNING COSTS" });
      pl.opexLines.forEach((l) => push(l, prevOf(prev?.opexLines || [], l.key)));
      push(pl.totalOpex, prev?.totalOpex.total);
      push(pl.net, prev?.net.total);
      return { columns: cols, rows };
    }
    case "sales:products": return breakdown(d.products, "Product");
    case "sales:types": return breakdown(d.types, "Type of order");
    case "sales:sources": return breakdown(d.sources, "Came from");
    case "sales:occasions": return breakdown(d.occasions, "Occasion");
    case "sales:weekdays":
      return { columns: [{ key: "label", label: "Day" }, { key: "orders", label: "Orders" }, { key: "sales", label: "Sales" }], rows: d.weekdays.map((w) => ({ ...w, sales: c2(w.sales) })) };
    case "customers:top":
      return {
        columns: [{ key: "name", label: "Customer" }, { key: "orders", label: "Orders" }, { key: "sales", label: "Sales this period" }, { key: "lifetime", label: "Sales all time" }, { key: "last_order", label: "Last order" }],
        rows: d.c.top.map((t) => ({ ...t, sales: c2(t.sales), lifetime: c2(t.lifetime) })),
      };
    case "customers:lapsed":
      return {
        columns: [{ key: "name", label: "Customer" }, { key: "phone", label: "Phone" }, { key: "email", label: "Email" }, { key: "orders", label: "Orders" }, { key: "lifetime", label: "Spent in all" }, { key: "last", label: "Last order" }, { key: "daysSince", label: "Days since" }, { key: "usualGap", label: "Usual gap (days)" }],
        rows: d.c.lapsed.map((l) => ({ ...l, lifetime: c2(l.lifetime) })),
      };
    case "operations:workload":
      return { columns: [{ key: "label", label: "Person" }, { key: "orders", label: "Orders" }, { key: "sales", label: "Sales" }], rows: d.ops.workload.map((w) => ({ ...w, sales: c2(w.sales) })) };
    case "operations:waste":
      return { columns: [{ key: "label", label: "Variety" }, { key: "stems", label: "Stems wasted" }, { key: "cost", label: "Cost" }], rows: d.ops.waste.map((w) => ({ ...w, cost: c2(w.cost) })) };
    case "cash:flow":
      return {
        columns: [{ key: "period", label: "Period" }, { key: "in", label: "Money in" }, { key: "out", label: "Money out" }, { key: "net", label: "Net" }],
        rows: d.flow.series.map((b) => ({ period: b.long, in: c2(b.cash_in), out: c2(b.cash_out), net: c2(b.cash_in - b.cash_out) })),
      };
    case "cash:invoices":
      return {
        columns: [{ key: "number", label: "Invoice" }, { key: "customer", label: "Customer" }, { key: "due", label: "Due" }, { key: "late", label: "Days late" }, { key: "total", label: "Total" }, { key: "paid", label: "Paid" }, { key: "balance", label: "Balance" }],
        rows: d.flow.ar.invoices.map((r) => ({ ...r, total: c2(r.total), paid: c2(r.paid), balance: c2(r.balance) })),
      };
    case "cash:orders":
      return {
        columns: [{ key: "id", label: "Order" }, { key: "customer_name", label: "Customer" }, { key: "delivery_date", label: "Delivery" }, { key: "status", label: "Status" }, { key: "total", label: "Total" }, { key: "paid", label: "Paid" }, { key: "balance", label: "Owed" }],
        rows: d.flow.ar.orders.map((o) => ({ ...o, total: c2(o.total), paid: c2(o.paid), balance: c2(o.balance) })),
      };
    case "hst:hst_invoices":
      return {
        columns: [{ key: "number", label: "Invoice" }, { key: "date", label: "Date" }, { key: "customer", label: "Customer" }, { key: "net", label: "Before tax" }, { key: "rate", label: "Tax rate %" }, { key: "tax", label: "HST" }, { key: "total", label: "Total" }],
        rows: d.hst.invoices.map((i) => ({ ...i, net: c2(i.net), tax: c2(i.tax), total: c2(i.total) })),
      };
    case "hst:hst_expenses":
      return {
        columns: [{ key: "expense_date", label: "Date" }, { key: "vendor", label: "Vendor" }, { key: "description", label: "What" }, { key: "category", label: "Category" }, { key: "amount", label: "Total" }, { key: "tax_amount", label: "HST" }, { key: "receipt", label: "Receipt photo" }],
        rows: d.hst.expenses.map((e) => ({ ...e, category: EXPENSE_LABELS[e.category] || e.category, amount: c2(e.amount), tax_amount: e.tax_amount == null ? "" : c2(e.tax_amount), receipt: e.has_receipt ? "yes" : "no" })),
      };
    case "team:commission":
      return {
        columns: [{ key: "name", label: "Person" }, { key: "orders", label: "Orders" }, { key: "sales", label: "Credited sales" }, { key: "commissionPct", label: "Rate %" }, { key: "commission", label: "Commission" }, { key: "won", label: "Deals won" }, { key: "touches", label: "Outreach logged" }, { key: "tasksDone", label: "Tasks done" }],
        rows: d.team.people.map((p) => ({ ...p, sales: c2(p.sales), commission: c2(p.commission) })),
      };
    default:
      return null;
  }
}
