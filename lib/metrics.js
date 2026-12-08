import { invoiceTotals } from "./db";
import { poTotals } from "./pricing";
import { STAGES, CONVERSATION_OUTCOMES, CALL_TYPES, MESSAGE_TYPES } from "./crm-constants";
import { periodRange, todayISO, addDays, zonedStart } from "./dates";

/*
 * Sales metrics, computed from the live database on every request.
 *
 * Money is kept on four separate rungs so nothing is double-counted:
 *   closed-won value  — what deals were won for (sales projection, CRM)
 *   booked orders     — orders created (operations)
 *   invoiced revenue  — invoices issued (billing)
 *   collected         — payments received (cash)
 * A deal that becomes an order that is invoiced and paid appears once on
 * each rung — never summed across rungs.
 */

export function resolveRange(sp) {
  const today = todayISO();
  const preset = ["daily", "weekly", "monthly", "quarterly", "yearly"].includes(sp?.period) ? sp.period : sp?.from ? "custom" : "monthly";
  if (preset === "custom") {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : periodRange("monthly", today)[0];
    const toIncl = /^\d{4}-\d{2}-\d{2}$/.test(sp.to || "") ? sp.to : today;
    return { period: "custom", from, to: addDays(toIncl, 1), label: `${from} → ${toIncl}` };
  }
  const [from, to] = periodRange(preset, today);
  return { period: preset, from, to, label: { daily: "Today", weekly: "This week", monthly: "This month", quarterly: "This quarter", yearly: "This year" }[preset] };
}

const goalPeriodFor = (p) => (p === "custom" ? "monthly" : p);

export async function salesMetrics(sql, crm, { from, to, period, pipeline = "all", ownerId = null, source = "", category = "" }) {
  // timestamps are compared from studio-local midnight; DATE columns use the plain dates
  const fromTs = zonedStart(from);
  const toTs = zonedStart(to);
  const pipe = ["b2b", "b2c"].includes(pipeline) ? pipeline : null;
  const owner = ownerId ? Number(ownerId) : null;
  const src = source || null;
  const cat = category || null;
  // opportunity filter, re-used everywhere
  const [won, lost, open, newOpps, hist, acts, quotes, orders, invoices, payments, contracts, goals, leads, custStats, calcs] = await Promise.all([
    sql`SELECT o.id, o.pipeline, o.value, o.created_at, o.won_at, o.owner_id, o.order_id FROM opportunities o
        LEFT JOIN customers cu ON cu.id = o.customer_id
        WHERE o.deleted_at IS NULL AND o.status = 'won' AND o.won_at >= ${fromTs}::timestamptz AND o.won_at < ${toTs}::timestamptz
          AND (${pipe}::text IS NULL OR o.pipeline = ${pipe}) AND (${owner}::int IS NULL OR o.owner_id = ${owner}::int)
          AND (${src}::text IS NULL OR o.lead_source = ${src}) AND (${cat}::text IS NULL OR cu.category = ${cat})`,
    sql`SELECT o.id, o.value, o.lost_reason FROM opportunities o LEFT JOIN customers cu ON cu.id = o.customer_id
        WHERE o.deleted_at IS NULL AND o.status = 'lost' AND o.lost_at >= ${fromTs}::timestamptz AND o.lost_at < ${toTs}::timestamptz
          AND (${pipe}::text IS NULL OR o.pipeline = ${pipe}) AND (${owner}::int IS NULL OR o.owner_id = ${owner}::int)
          AND (${src}::text IS NULL OR o.lead_source = ${src}) AND (${cat}::text IS NULL OR cu.category = ${cat})`,
    sql`SELECT o.id, o.pipeline, o.stage, o.value, o.expected_close, o.required_date FROM opportunities o
        LEFT JOIN customers cu ON cu.id = o.customer_id
        WHERE o.deleted_at IS NULL AND o.status = 'open'
          AND (${pipe}::text IS NULL OR o.pipeline = ${pipe}) AND (${owner}::int IS NULL OR o.owner_id = ${owner}::int)
          AND (${src}::text IS NULL OR o.lead_source = ${src}) AND (${cat}::text IS NULL OR cu.category = ${cat})`,
    sql`SELECT COUNT(*)::int AS n FROM opportunities o WHERE o.deleted_at IS NULL AND o.created_at >= ${fromTs}::timestamptz AND o.created_at < ${toTs}::timestamptz
          AND (${pipe}::text IS NULL OR o.pipeline = ${pipe}) AND (${owner}::int IS NULL OR o.owner_id = ${owner}::int)
          AND (${src}::text IS NULL OR o.lead_source = ${src})`,
    sql`SELECT h.to_stage, h.pipeline, COUNT(DISTINCT h.opportunity_id)::int AS n FROM stage_history h
        JOIN opportunities o ON o.id = h.opportunity_id
        WHERE o.deleted_at IS NULL AND h.changed_at >= ${fromTs}::timestamptz AND h.changed_at < ${toTs}::timestamptz
          AND (${pipe}::text IS NULL OR h.pipeline = ${pipe}) AND (${owner}::int IS NULL OR o.owner_id = ${owner}::int)
          AND (${src}::text IS NULL OR o.lead_source = ${src})
        GROUP BY h.to_stage, h.pipeline`,
    sql`SELECT s.type, s.outcome, COUNT(*)::int AS n FROM sales_activities s LEFT JOIN opportunities o ON o.id = s.opportunity_id
        WHERE s.deleted_at IS NULL AND s.occurred_at >= ${fromTs}::timestamptz AND s.occurred_at < ${toTs}::timestamptz
          AND (${pipe}::text IS NULL OR o.pipeline = ${pipe}) AND (${owner}::int IS NULL OR s.owner_id = ${owner}::int)
        GROUP BY s.type, s.outcome`,
    sql`SELECT i.id, i.status, i.items, i.tax_rate, i.discount FROM invoices i LEFT JOIN opportunities o ON o.id = i.opportunity_id
        WHERE i.deleted_at IS NULL AND i.kind = 'quote' AND i.created_at >= ${fromTs}::timestamptz AND i.created_at < ${toTs}::timestamptz
          AND (${pipe}::text IS NULL OR o.pipeline = ${pipe} OR (o.id IS NULL AND ${pipe}::text = 'b2c'))
          AND (${owner}::int IS NULL OR o.owner_id = ${owner}::int)`,
    sql`SELECT ord.id, ord.total, ord.customer_id, ord.po_id, ord.opportunity_id, ord.order_type FROM orders ord
        LEFT JOIN opportunities o ON o.id = ord.opportunity_id LEFT JOIN customers cu ON cu.id = ord.customer_id
        WHERE ord.deleted_at IS NULL AND ord.status <> 'cancelled' AND ord.created_at >= ${fromTs}::timestamptz AND ord.created_at < ${toTs}::timestamptz
          AND (${pipe}::text IS NULL OR COALESCE(o.pipeline, CASE WHEN ord.order_type = 'wholesale' OR ord.po_id IS NOT NULL THEN 'b2b' ELSE 'b2c' END) = ${pipe})
          AND (${owner}::int IS NULL OR COALESCE(o.owner_id, ord.assigned_user_id) = ${owner}::int)
          AND (${cat}::text IS NULL OR cu.category = ${cat})`,
    sql`SELECT i.items, i.tax_rate, i.discount FROM invoices i LEFT JOIN orders ord ON ord.id = i.order_id
        LEFT JOIN opportunities o ON o.id = COALESCE(i.opportunity_id, ord.opportunity_id) LEFT JOIN customers cu ON cu.id = i.customer_id
        WHERE i.deleted_at IS NULL AND i.kind = 'invoice' AND i.status <> 'void' AND i.issue_date >= ${from}::date AND i.issue_date < ${to}::date
          AND (${pipe}::text IS NULL OR COALESCE(o.pipeline, CASE WHEN ord.order_type = 'wholesale' OR i.po_id IS NOT NULL THEN 'b2b' ELSE 'b2c' END) = ${pipe})
          AND (${owner}::int IS NULL OR COALESCE(o.owner_id, ord.assigned_user_id) = ${owner}::int)
          AND (${cat}::text IS NULL OR cu.category = ${cat})`,
    sql`SELECT COALESCE(SUM(p.amount),0)::numeric AS s FROM payments p LEFT JOIN orders ord ON ord.id = p.order_id
        LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN orders ord2 ON ord2.id = i.order_id
        LEFT JOIN opportunities o ON o.id = COALESCE(ord.opportunity_id, ord2.opportunity_id, i.opportunity_id)
        LEFT JOIN customers cu ON cu.id = p.customer_id
        WHERE p.deleted_at IS NULL AND p.paid_date >= ${from}::date AND p.paid_date < ${to}::date
          AND (${pipe}::text IS NULL OR COALESCE(o.pipeline, CASE WHEN COALESCE(ord.order_type, ord2.order_type) = 'wholesale' OR i.po_id IS NOT NULL THEN 'b2b' ELSE 'b2c' END) = ${pipe})
          AND (${owner}::int IS NULL OR COALESCE(o.owner_id, ord.assigned_user_id, ord2.assigned_user_id) = ${owner}::int)
          AND (${cat}::text IS NULL OR cu.category = ${cat})`,
    sql`SELECT status, COALESCE(SUM(est_monthly_value),0)::numeric AS v, COUNT(*)::int AS n FROM contracts
        WHERE deleted_at IS NULL AND status IN ('active','renewal_due') GROUP BY status`,
    sql`SELECT * FROM sales_goals WHERE pipeline = ${pipe || "all"} AND (user_id IS NULL OR user_id = ${owner || 0})`,
    sql`SELECT
          (SELECT COUNT(*)::int FROM contacts WHERE deleted_at IS NULL AND kind = 'b2c' AND created_at >= ${fromTs}::timestamptz AND created_at < ${toTs}::timestamptz
             AND (${owner}::int IS NULL OR owner_id = ${owner}::int) AND (${src}::text IS NULL OR lead_source = ${src})) AS b2c,
          (SELECT COUNT(*)::int FROM accounts WHERE deleted_at IS NULL AND created_at >= ${fromTs}::timestamptz AND created_at < ${toTs}::timestamptz
             AND (${owner}::int IS NULL OR owner_id = ${owner}::int) AND (${src}::text IS NULL OR lead_source = ${src})) AS b2b`,
    sql`SELECT
          COUNT(*) FILTER (WHERE first_order >= ${fromTs}::timestamptz)::int AS new_customers,
          COUNT(*) FILTER (WHERE first_order < ${fromTs}::timestamptz)::int AS returning_customers
        FROM (SELECT ord.customer_id, MIN(ord.created_at) AS first_order,
                     bool_or(ord.created_at >= ${fromTs}::timestamptz AND ord.created_at < ${toTs}::timestamptz) AS in_range
              FROM orders ord LEFT JOIN customers cu ON cu.id = ord.customer_id
              WHERE ord.deleted_at IS NULL AND ord.status <> 'cancelled' AND ord.customer_id IS NOT NULL
                AND (${cat}::text IS NULL OR cu.category = ${cat})
                AND (${pipe}::text IS NULL OR (CASE WHEN ord.order_type = 'wholesale' OR ord.po_id IS NOT NULL THEN 'b2b' ELSE 'b2c' END) = ${pipe})
              GROUP BY ord.customer_id) x
        WHERE in_range`,
    sql`SELECT DISTINCT ON (opportunity_id) opportunity_id, results FROM profit_calcs
        WHERE deleted_at IS NULL AND opportunity_id IS NOT NULL ORDER BY opportunity_id, created_at DESC`,
  ]);

  const probs = crm.probabilities;
  const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);
  const closedWon = sum(won, (o) => o.value);
  const openValue = sum(open, (o) => o.value);
  const weighted = sum(open, (o) => Number(o.value) * (Number(probs[o.pipeline]?.[o.stage] ?? 0) / 100));
  const inPeriod = (o) => {
    const d = String(o.expected_close || o.required_date || "").slice(0, 10);
    return d && d >= from && d < to;
  };
  const weightedInPeriod = sum(open.filter(inPeriod), (o) => Number(o.value) * (Number(probs[o.pipeline]?.[o.stage] ?? 0) / 100));
  const forecast = closedWon + weightedInPeriod;
  const booked = sum(orders, (o) => o.total);
  const invoiced = sum(invoices, (i) => invoiceTotals(i).total);
  const collected = Number(payments[0]?.s || 0);

  // estimated gross profit on booked orders: PO estimate → saved profit check → otherwise unestimated
  const poIds = orders.filter((o) => o.po_id).map((o) => o.po_id);
  const pos = poIds.length ? await sql`SELECT * FROM purchase_orders WHERE id = ANY(${poIds}::int[])` : [];
  const calcByOpp = Object.fromEntries(calcs.map((c) => [c.opportunity_id, c.results]));
  let estGP = 0; let estimatedOn = 0;
  for (const o of orders) {
    const po = pos.find((p) => p.id === o.po_id);
    if (po) { const t = poTotals(po); estGP += t.estGrossProfit || 0; estimatedOn += Number(o.total); continue; }
    const c = calcByOpp[o.opportunity_id];
    if (c && c.marginPct != null) { estGP += Number(o.total) * (Number(c.marginPct) / 100); estimatedOn += Number(o.total); }
  }

  const histMap = {};
  for (const h of hist) histMap[`${h.pipeline}:${h.to_stage}`] = (histMap[`${h.pipeline}:${h.to_stage}`] || 0) + h.n;
  const histCount = (keys) => keys.reduce((s, k) => s + (pipe ? histMap[`${pipe}:${k}`] || 0 : (histMap[`b2b:${k}`] || 0) + (histMap[`b2c:${k}`] || 0)), 0);
  const actCount = (f) => acts.filter(f).reduce((s, a) => s + a.n, 0);

  const cycleDays = won.length ? won.reduce((s, o) => s + (new Date(o.won_at) - new Date(o.created_at)) / 86400000, 0) / won.length : null;
  // A target set for one period is pro-rated to others (e.g. a monthly goal
  // becomes the weekly or yearly one) so every view has something to aim at.
  const DAYS = { daily: 1, weekly: 7, monthly: 365 / 12, quarterly: 365 / 4, yearly: 365 };
  const want = goalPeriodFor(period);
  const spanDays = period === "custom" ? Math.max(1, (new Date(to) - new Date(from)) / 86400000) : DAYS[want];
  const pickGoal = (list) => {
    const exact = period !== "custom" && list.find((x) => x.period === want);
    if (exact) return { t: Number(exact.target), from: null };
    const src = list.find((x) => x.period === "monthly") || list[0];
    if (!src) return null;
    return { t: (Number(src.target) / DAYS[src.period]) * spanDays, from: src.period };
  };
  const goalInfo = (metric) => {
    const g = goals.filter((x) => x.metric === metric);
    return (owner ? pickGoal(g.filter((x) => x.user_id === owner)) : null) || pickGoal(g.filter((x) => x.user_id == null));
  };
  const goal = (metric) => Math.round((goalInfo(metric)?.t || 0) * 100) / 100;
  const target = goal("revenue");
  const targetFrom = goalInfo("revenue")?.from || null;

  const quotesAccepted = quotes.filter((q) => q.status === "accepted").length;
  const outreach = actCount((a) => a.type !== "note");

  // Funnel (cohort): deals created in the period, by the furthest stage each
  // has reached so far. Skipped stages count as passed, so it never exceeds 100%.
  const cohort = await sql`SELECT o.id, o.pipeline, o.stage, array_agg(h.to_stage) AS stages
    FROM opportunities o LEFT JOIN stage_history h ON h.opportunity_id = o.id
    WHERE o.deleted_at IS NULL AND o.created_at >= ${fromTs}::timestamptz AND o.created_at < ${toTs}::timestamptz
      AND (${pipe}::text IS NULL OR o.pipeline = ${pipe}) AND (${owner}::int IS NULL OR o.owner_id = ${owner}::int)
      AND (${src}::text IS NULL OR o.lead_source = ${src})
    GROUP BY o.id`;
  const funnelPipes = pipe ? [pipe] : ["b2b", "b2c"];
  const funnel = funnelPipes.map((p) => {
    const steps = STAGES[p].filter((s) => !["closed_lost", "nurture"].includes(s.key));
    const idx = (k) => steps.findIndex((s) => s.key === k);
    const furthest = cohort.filter((o) => o.pipeline === p)
      .map((o) => Math.max(0, ...[o.stage, ...(o.stages || [])].map(idx)));
    return { pipeline: p, total: furthest.length, stages: steps.map((s, i) => ({ key: s.key, label: s.label, n: furthest.filter((f) => f >= i).length })) };
  });
  const lostReasons = Object.entries(lost.reduce((m, o) => { const k = o.lost_reason || "Not recorded"; m[k] = (m[k] || 0) + 1; return m; }, {}))
    .map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n);
  const contractActive = contracts.reduce((s, c) => s + Number(c.v), 0);
  const renewal = contracts.find((c) => c.status === "renewal_due");

  return {
    closedWon, dealsWon: won.length, dealsLost: lost.length, avgDeal: won.length ? closedWon / won.length : 0,
    winRate: won.length + lost.length ? (won.length / (won.length + lost.length)) * 100 : null,
    cycleDays,
    openValue, openCount: open.length, weighted, weightedInPeriod, forecast,
    target, targetFrom, gap: target ? target - closedWon : null, attainment: target ? (closedWon / target) * 100 : null,
    booked, bookedCount: orders.length, invoiced, collected,
    estGrossProfit: estGP, estimatedOn,
    newLeads: Number(leads[0]?.b2c || 0) * (pipe === "b2b" ? 0 : 1) + Number(leads[0]?.b2b || 0) * (pipe === "b2c" ? 0 : 1),
    newOpps: newOpps[0]?.n || 0,
    outreach,
    calls: actCount((a) => CALL_TYPES.includes(a.type)),
    messages: actCount((a) => MESSAGE_TYPES.includes(a.type)),
    conversations: actCount((a) => CONVERSATION_OUTCOMES.includes(a.outcome) || ["meeting", "discovery_call", "connected_call"].includes(a.type)),
    meetingsBooked: histCount(["meeting_booked", "consultation"]),
    meetingsCompleted: histCount(["meeting_completed"]) + actCount((a) => a.type === "meeting"),
    quotesIssued: quotes.length, quotesAccepted,
    quoteConversion: quotes.length ? (quotesAccepted / quotes.length) * 100 : null,
    newCustomers: custStats[0]?.new_customers || 0, returningCustomers: custStats[0]?.returning_customers || 0,
    contractMonthly: contractActive, renewalCount: renewal?.n || 0, renewalValue: Number(renewal?.v || 0),
    funnel, lostReasons,
    goals: { calls: goal("calls"), meetings_booked: goal("meetings_booked"), deals_won: goal("deals_won"), gross_profit: goal("gross_profit") },
  };
}

/* Per-person performance for the team view. */
export async function teamMetrics(sql, { from, to }) {
  const fromTs = zonedStart(from);
  const toTs = zonedStart(to);
  const [users, acts, opps, won, quotes, hist] = await Promise.all([
    sql`SELECT id, name, role FROM users ORDER BY name`,
    sql`SELECT owner_id, type, outcome, COUNT(*)::int AS n FROM sales_activities
        WHERE deleted_at IS NULL AND occurred_at >= ${fromTs}::timestamptz AND occurred_at < ${toTs}::timestamptz GROUP BY owner_id, type, outcome`,
    sql`SELECT owner_id, COUNT(*)::int AS n FROM opportunities WHERE deleted_at IS NULL AND created_at >= ${fromTs}::timestamptz AND created_at < ${toTs}::timestamptz GROUP BY owner_id`,
    sql`SELECT o.owner_id, o.id, o.value, o.order_id, ord.po_id, ord.total AS order_total FROM opportunities o LEFT JOIN orders ord ON ord.id = o.order_id
        WHERE o.deleted_at IS NULL AND o.status = 'won' AND o.won_at >= ${fromTs}::timestamptz AND o.won_at < ${toTs}::timestamptz`,
    sql`SELECT o.owner_id, COUNT(*)::int AS n FROM invoices i JOIN opportunities o ON o.id = i.opportunity_id
        WHERE i.deleted_at IS NULL AND i.kind = 'quote' AND i.status <> 'draft' AND i.created_at >= ${fromTs}::timestamptz AND i.created_at < ${toTs}::timestamptz GROUP BY o.owner_id`,
    sql`SELECT o.owner_id, h.to_stage, COUNT(DISTINCT h.opportunity_id)::int AS n FROM stage_history h JOIN opportunities o ON o.id = h.opportunity_id
        WHERE h.changed_at >= ${fromTs}::timestamptz AND h.changed_at < ${toTs}::timestamptz AND h.to_stage IN ('meeting_booked','consultation','meeting_completed','closed_lost')
        GROUP BY o.owner_id, h.to_stage`,
  ]);
  const calcs = await sql`SELECT DISTINCT ON (opportunity_id) opportunity_id, results FROM profit_calcs WHERE deleted_at IS NULL AND opportunity_id IS NOT NULL ORDER BY opportunity_id, created_at DESC`;
  const poIds = won.filter((w) => w.po_id).map((w) => w.po_id);
  const pos = poIds.length ? await sql`SELECT * FROM purchase_orders WHERE id = ANY(${poIds}::int[])` : [];
  return users.map((u) => {
    const a = acts.filter((x) => x.owner_id === u.id);
    const c = (f) => a.filter(f).reduce((s, x) => s + x.n, 0);
    const h = (keys) => hist.filter((x) => x.owner_id === u.id && keys.includes(x.to_stage)).reduce((s, x) => s + x.n, 0);
    const w = won.filter((x) => x.owner_id === u.id);
    let gp = 0;
    for (const d of w) {
      const po = pos.find((p) => p.id === d.po_id);
      if (po) { gp += poTotals(po).estGrossProfit || 0; continue; }
      const calc = calcs.find((x) => x.opportunity_id === d.id);
      if (calc?.results?.marginPct != null) gp += Number(d.order_total || d.value) * (Number(calc.results.marginPct) / 100);
    }
    const lost = h(["closed_lost"]);
    return {
      id: u.id, name: u.name, role: u.role,
      calls: c((x) => CALL_TYPES.includes(x.type)),
      conversations: c((x) => CONVERSATION_OUTCOMES.includes(x.outcome) || ["meeting", "discovery_call", "connected_call"].includes(x.type)),
      messages: c((x) => MESSAGE_TYPES.includes(x.type)),
      meetings_booked: h(["meeting_booked", "consultation"]),
      meetings_completed: h(["meeting_completed"]) + c((x) => x.type === "meeting"),
      opportunities: opps.find((x) => x.owner_id === u.id)?.n || 0,
      quotes: quotes.find((x) => x.owner_id === u.id)?.n || 0,
      deals_won: w.length,
      revenue: w.reduce((s, x) => s + Number(x.value || 0), 0),
      gross_profit: gp,
      win_rate: w.length + lost ? (w.length / (w.length + lost)) * 100 : null,
      conv_rate: c((x) => x.type !== "note") ? (c((x) => CONVERSATION_OUTCOMES.includes(x.outcome)) / c((x) => x.type !== "note")) * 100 : null,
    };
  });
}

export const GOAL_METRICS = [
  ["revenue", "Closed-won revenue ($)"], ["gross_profit", "Gross profit ($)"], ["calls", "Cold calls"],
  ["conversations", "Conversations"], ["messages", "Emails & messages"], ["meetings_booked", "Meetings booked"],
  ["meetings_completed", "Meetings completed"], ["opportunities", "Opportunities created"], ["quotes", "Quotes sent"],
  ["deals_won", "Deals closed"],
];
