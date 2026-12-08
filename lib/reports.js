import { invoiceTotals } from "./db";
import { poTotals } from "./pricing";
import { salesMetrics, teamMetrics } from "./metrics";
import { todayISO, zonedStart } from "./dates";
import { STAGES, CONVERSATION_OUTCOMES, ACTIVITY_LABEL, stageLabel, CATEGORY_LABEL } from "./crm-constants";

/*
 * Sales reports. Each report returns { columns, rows, note } so the same
 * definition drives the on-screen table and the CSV export.
 * `team: true` reports cover the whole business and need "see everything"
 * permission; the rest are filtered to the viewer's own records otherwise.
 */
export const REPORTS = [
  { key: "b2b_vs_b2c", label: "B2B vs B2C sales", team: false },
  { key: "by_member", label: "Sales by team member", team: true },
  { key: "by_source", label: "Sales by lead source", team: false },
  { key: "by_industry", label: "Sales by industry (B2B)", team: false },
  { key: "by_customer", label: "Revenue by customer", team: true },
  { key: "by_occasion", label: "Revenue by occasion", team: true },
  { key: "quote_conversion", label: "Quote conversion", team: false },
  { key: "pipeline_conversion", label: "Pipeline conversion", team: false },
  { key: "activity", label: "Sales activity effectiveness", team: false },
  { key: "ltv", label: "Customer lifetime value", team: true },
  { key: "retention", label: "Customer retention (cohorts)", team: true },
  { key: "contracts", label: "Contract revenue", team: true },
  { key: "gp_order", label: "Gross profit by order", team: true },
  { key: "gp_customer", label: "Gross profit by customer", team: true },
  { key: "cycle", label: "Average sales cycle", team: false },
  { key: "lost", label: "Lost deal reasons", team: false },
];

const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const r2 = (x) => (x == null || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 100) / 100);
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export async function buildReport(sql, crm, key, { from, to, owner = null }) {
  const own = owner ? Number(owner) : null;
  const fromTs = zonedStart(from);
  const toTs = zonedStart(to);
  switch (key) {
    case "b2b_vs_b2c": {
      const rows = [];
      for (const p of ["b2b", "b2c"]) {
        const m = await salesMetrics(sql, crm, { from, to, period: "custom", pipeline: p, ownerId: own });
        rows.push({ pipeline: p.toUpperCase(), won: m.dealsWon, won_value: r2(m.closedWon), lost: m.dealsLost, win_rate: m.winRate == null ? null : r2(m.winRate),
          avg_deal: r2(m.avgDeal), booked: r2(m.booked), invoiced: r2(m.invoiced), collected: r2(m.collected), open_pipeline: r2(m.openValue), weighted: r2(m.weighted) });
      }
      return { columns: cols("pipeline:Pipeline", "won:Deals won:n", "won_value:Closed-won:$", "lost:Lost:n", "win_rate:Win rate:%", "avg_deal:Avg deal:$", "booked:Booked orders:$", "invoiced:Invoiced:$", "collected:Collected:$", "open_pipeline:Open pipeline:$", "weighted:Weighted:$"), rows,
        note: "Closed-won, booked, invoiced and collected are separate measures — don't add them together." };
    }
    case "by_member": {
      const rows = (await teamMetrics(sql, { from, to })).map((r) => ({ ...r, revenue: r2(r.revenue), gross_profit: r2(r.gross_profit), win_rate: r.win_rate == null ? null : r2(r.win_rate), conv_rate: r.conv_rate == null ? null : r2(r.conv_rate) }));
      return { columns: cols("name:Team member", "calls:Calls:n", "conversations:Conversations:n", "messages:Emails & messages:n", "meetings_booked:Meetings booked:n", "meetings_completed:Meetings held:n", "opportunities:Deals created:n", "quotes:Quotes sent:n", "deals_won:Deals won:n", "revenue:Closed-won:$", "gross_profit:Est. gross profit:$", "win_rate:Win rate:%", "conv_rate:Touch → conversation:%"), rows };
    }
    case "by_source":
    case "by_industry": {
      const byIndustry = key === "by_industry";
      // (two explicit queries — the Neon driver doesn't compose SQL fragments)
      const rows = byIndustry
        ? await sql`SELECT COALESCE(NULLIF(a.industry,''), 'Not set') AS k,
            COUNT(*) FILTER (WHERE o.created_at >= ${fromTs}::timestamptz AND o.created_at < ${toTs}::timestamptz)::int AS created,
            COUNT(*) FILTER (WHERE o.status = 'won' AND o.won_at >= ${fromTs}::timestamptz AND o.won_at < ${toTs}::timestamptz)::int AS won,
            COALESCE(SUM(o.value) FILTER (WHERE o.status = 'won' AND o.won_at >= ${fromTs}::timestamptz AND o.won_at < ${toTs}::timestamptz), 0)::numeric AS won_value,
            COUNT(*) FILTER (WHERE o.status = 'lost' AND o.lost_at >= ${fromTs}::timestamptz AND o.lost_at < ${toTs}::timestamptz)::int AS lost,
            COUNT(*) FILTER (WHERE o.status = 'open')::int AS open_now,
            COALESCE(SUM(o.value) FILTER (WHERE o.status = 'open'), 0)::numeric AS open_value
          FROM opportunities o LEFT JOIN accounts a ON a.id = o.account_id
          WHERE o.deleted_at IS NULL AND o.pipeline = 'b2b' AND (${own}::int IS NULL OR o.owner_id = ${own}::int)
          GROUP BY 1 ORDER BY won_value DESC, created DESC`
        : await sql`SELECT COALESCE(NULLIF(o.lead_source,''), 'Not set') AS k,
            COUNT(*) FILTER (WHERE o.created_at >= ${fromTs}::timestamptz AND o.created_at < ${toTs}::timestamptz)::int AS created,
            COUNT(*) FILTER (WHERE o.status = 'won' AND o.won_at >= ${fromTs}::timestamptz AND o.won_at < ${toTs}::timestamptz)::int AS won,
            COALESCE(SUM(o.value) FILTER (WHERE o.status = 'won' AND o.won_at >= ${fromTs}::timestamptz AND o.won_at < ${toTs}::timestamptz), 0)::numeric AS won_value,
            COUNT(*) FILTER (WHERE o.status = 'lost' AND o.lost_at >= ${fromTs}::timestamptz AND o.lost_at < ${toTs}::timestamptz)::int AS lost,
            COUNT(*) FILTER (WHERE o.status = 'open')::int AS open_now,
            COALESCE(SUM(o.value) FILTER (WHERE o.status = 'open'), 0)::numeric AS open_value
          FROM opportunities o
          WHERE o.deleted_at IS NULL AND (${own}::int IS NULL OR o.owner_id = ${own}::int)
          GROUP BY 1 ORDER BY won_value DESC, created DESC`;
      return {
        columns: cols(`k:${byIndustry ? "Industry" : "Lead source"}`, "created:Deals created:n", "won:Won:n", "won_value:Closed-won:$", "lost:Lost:n", "win_rate:Win rate:%", "open_now:Open now:n", "open_value:Open value:$"),
        rows: rows.map((r) => ({ ...r, won_value: r2(r.won_value), open_value: r2(r.open_value), win_rate: pct(r.won, r.won + r.lost) })),
      };
    }
    case "by_customer": {
      const rows = await sql`SELECT c.id, c.name, c.category, COUNT(o.id)::int AS orders, COALESCE(SUM(o.total),0)::numeric AS booked,
          COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.deleted_at IS NULL AND p.customer_id = c.id AND p.paid_date >= ${from}::date AND p.paid_date < ${to}::date),0)::numeric AS collected
        FROM customers c JOIN orders o ON o.customer_id = c.id
        WHERE c.deleted_at IS NULL AND o.deleted_at IS NULL AND o.status <> 'cancelled' AND o.created_at >= ${fromTs}::timestamptz AND o.created_at < ${toTs}::timestamptz
        GROUP BY c.id ORDER BY booked DESC LIMIT 500`;
      return { columns: cols("name:Customer", "category:Category", "orders:Orders:n", "booked:Booked:$", "collected:Collected in period:$"),
        rows: rows.map((r) => ({ ...r, category: CATEGORY_LABEL[r.category] || "", booked: r2(r.booked), collected: r2(r.collected) })) };
    }
    case "by_occasion": {
      const rows = await sql`SELECT COALESCE(NULLIF(trim(occasion),''), 'Not specified') AS k, COUNT(*)::int AS orders,
          COALESCE(SUM(total),0)::numeric AS booked, COALESCE(AVG(NULLIF(total,0)),0)::numeric AS avg
        FROM orders WHERE deleted_at IS NULL AND status <> 'cancelled' AND created_at >= ${fromTs}::timestamptz AND created_at < ${toTs}::timestamptz
        GROUP BY 1 ORDER BY booked DESC`;
      return { columns: cols("k:Occasion", "orders:Orders:n", "booked:Booked:$", "avg:Average order:$"), rows: rows.map((r) => ({ ...r, booked: r2(r.booked), avg: r2(r.avg) })) };
    }
    case "quote_conversion": {
      const qs = await sql`SELECT i.*, o.pipeline FROM invoices i LEFT JOIN opportunities o ON o.id = i.opportunity_id
        WHERE i.deleted_at IS NULL AND i.kind = 'quote' AND i.created_at >= ${fromTs}::timestamptz AND i.created_at < ${toTs}::timestamptz
          AND (${own}::int IS NULL OR o.owner_id = ${own}::int)`;
      const groups = {};
      for (const q of qs) {
        const k = q.pipeline ? q.pipeline.toUpperCase() : "Not linked to a deal";
        const g = (groups[k] ||= { k, issued: 0, value: 0, accepted: 0, accepted_value: 0, declined: 0, expired: 0, open: 0 });
        const t = invoiceTotals(q).total;
        g.issued++; g.value += t;
        const lapsed = ["draft", "sent"].includes(q.status) && q.due_date && day(q.due_date) < todayISO();
        if (q.status === "accepted") { g.accepted++; g.accepted_value += t; }
        else if (q.status === "declined") g.declined++;
        else if (q.status === "expired" || lapsed) g.expired++;
        else if (q.status !== "void") g.open++;
      }
      return { columns: cols("k:Group", "issued:Quotes:n", "value:Quoted value:$", "accepted:Accepted:n", "accepted_value:Accepted value:$", "declined:Declined:n", "expired:Expired:n", "open:Still open:n", "rate:Acceptance:%"),
        rows: Object.values(groups).map((g) => ({ ...g, value: r2(g.value), accepted_value: r2(g.accepted_value), rate: pct(g.accepted, g.issued) })) };
    }
    case "pipeline_conversion": {
      const hist = await sql`SELECT h.pipeline, h.from_stage, h.to_stage, h.seconds_in_prev, h.opportunity_id FROM stage_history h
        JOIN opportunities o ON o.id = h.opportunity_id
        WHERE o.deleted_at IS NULL AND h.changed_at >= ${fromTs}::timestamptz AND h.changed_at < ${toTs}::timestamptz AND (${own}::int IS NULL OR o.owner_id = ${own}::int)`;
      const rows = [];
      for (const p of ["b2b", "b2c"]) {
        const stages = STAGES[p].filter((s) => !["nurture", "closed_lost"].includes(s.key));
        const reached = (k) => new Set(hist.filter((h) => h.pipeline === p && h.to_stage === k).map((h) => h.opportunity_id)).size;
        const leaving = (k) => hist.filter((h) => h.pipeline === p && h.from_stage === k && h.seconds_in_prev != null);
        stages.forEach((s, i) => {
          const n = reached(s.key);
          const next = stages[i + 1] ? reached(stages[i + 1].key) : null;
          const out = leaving(s.key);
          rows.push({ pipeline: p.toUpperCase(), stage: s.label, reached: n, to_next: next == null ? null : pct(next, n),
            avg_days: out.length ? r2(out.reduce((a, h) => a + h.seconds_in_prev, 0) / out.length / 86400) : null });
        });
      }
      return { columns: cols("pipeline:Pipeline", "stage:Stage", "reached:Deals reaching stage:n", "to_next:→ next stage:%", "avg_days:Avg days in stage:n"), rows,
        note: "Counts deals that entered each stage during the period. Deals can skip stages, so “→ next stage” can exceed 100%." };
    }
    case "activity": {
      const rows = await sql`SELECT s.type, COUNT(*)::int AS n,
          COUNT(*) FILTER (WHERE s.outcome = ANY(${CONVERSATION_OUTCOMES}::text[]))::int AS conversations,
          COUNT(*) FILTER (WHERE s.outcome = 'meeting_booked')::int AS meetings,
          COUNT(*) FILTER (WHERE s.outcome = 'not_interested')::int AS not_interested,
          COUNT(DISTINCT s.opportunity_id) FILTER (WHERE o.status = 'won')::int AS deals_later_won
        FROM sales_activities s LEFT JOIN opportunities o ON o.id = s.opportunity_id
        WHERE s.deleted_at IS NULL AND s.occurred_at >= ${fromTs}::timestamptz AND s.occurred_at < ${toTs}::timestamptz AND (${own}::int IS NULL OR s.owner_id = ${own}::int)
        GROUP BY s.type ORDER BY n DESC`;
      return { columns: cols("type:Activity", "n:Logged:n", "conversations:Conversations:n", "conv_rate:Conversation rate:%", "meetings:Meetings booked:n", "meeting_rate:Meeting rate:%", "not_interested:Not interested:n", "deals_later_won:Deals touched that were won:n"),
        rows: rows.map((r) => ({ ...r, type: ACTIVITY_LABEL[r.type] || r.type, conv_rate: pct(r.conversations, r.n), meeting_rate: pct(r.meetings, r.n) })) };
    }
    case "ltv": {
      const rows = await sql`SELECT c.name, c.category, c.type, COUNT(o.id)::int AS orders, COALESCE(SUM(o.total),0)::numeric AS ltv,
          COALESCE(AVG(NULLIF(o.total,0)),0)::numeric AS avg, MIN(o.delivery_date) AS first_d, MAX(o.delivery_date) AS last_d
        FROM customers c JOIN orders o ON o.customer_id = c.id AND o.deleted_at IS NULL AND o.status <> 'cancelled'
        WHERE c.deleted_at IS NULL GROUP BY c.id ORDER BY ltv DESC LIMIT 500`;
      return { columns: cols("name:Customer", "category:Category", "orders:Orders:n", "ltv:Lifetime value:$", "avg:Average order:$", "first_d:First order", "last_d:Latest order"),
        rows: rows.map((r) => ({ ...r, category: CATEGORY_LABEL[r.category] || r.type, ltv: r2(r.ltv), avg: r2(r.avg), first_d: day(r.first_d), last_d: day(r.last_d) })),
        note: "All-time, booked orders (not cancelled)." };
    }
    case "retention": {
      const rows = await sql`WITH firsts AS (
          SELECT customer_id, MIN(created_at) AS first_at, COUNT(*)::int AS n FROM orders
          WHERE deleted_at IS NULL AND status <> 'cancelled' AND customer_id IS NOT NULL GROUP BY customer_id)
        SELECT to_char(date_trunc('month', first_at), 'YYYY-MM') AS cohort, COUNT(*)::int AS customers,
          COUNT(*) FILTER (WHERE n >= 2)::int AS returned, COUNT(*) FILTER (WHERE n >= 3)::int AS three_plus
        FROM firsts WHERE first_at >= date_trunc('month', ${todayISO()}::date) - interval '11 months'
        GROUP BY 1 ORDER BY 1`;
      return { columns: cols("cohort:First-order month", "customers:New customers:n", "returned:Ordered again:n", "rate:Retention:%", "three_plus:3+ orders:n"),
        rows: rows.map((r) => ({ ...r, rate: pct(r.returned, r.customers) })), note: "Last 12 monthly cohorts. Recent cohorts have had less time to return." };
    }
    case "contracts": {
      const rows = await sql`SELECT c.title, a.name AS account, c.status, c.est_monthly_value, c.start_date, c.end_date, c.renewal_date,
          (SELECT COUNT(*)::int FROM purchase_orders p WHERE p.contract_id = c.id AND p.deleted_at IS NULL AND p.status <> 'cancelled') AS pos,
          (SELECT COALESCE(SUM(o.total),0) FROM orders o JOIN purchase_orders p ON p.order_id = o.id
             WHERE p.contract_id = c.id AND o.deleted_at IS NULL AND o.status <> 'cancelled' AND o.created_at >= ${fromTs}::timestamptz AND o.created_at < ${toTs}::timestamptz)::numeric AS booked
        FROM contracts c JOIN accounts a ON a.id = c.account_id WHERE c.deleted_at IS NULL ORDER BY c.est_monthly_value DESC NULLS LAST`;
      return { columns: cols("title:Contract", "account:Account", "status:Status", "est_monthly_value:Monthly value:$", "annual:Annual run-rate:$", "pos:POs:n", "booked:Booked from POs (period):$", "renewal_date:Renewal"),
        rows: rows.map((r) => ({ ...r, est_monthly_value: r2(r.est_monthly_value), annual: r2(Number(r.est_monthly_value || 0) * 12), booked: r2(r.booked), renewal_date: day(r.renewal_date || r.end_date) })) };
    }
    case "gp_order":
    case "gp_customer": {
      const orders = await sql`SELECT o.id, o.customer_id, o.customer_name, o.total, o.po_id, o.opportunity_id, o.delivery_date, o.status
        FROM orders o WHERE o.deleted_at IS NULL AND o.status <> 'cancelled' AND o.created_at >= ${fromTs}::timestamptz AND o.created_at < ${toTs}::timestamptz
        ORDER BY o.delivery_date DESC LIMIT 1000`;
      const poIds = orders.filter((o) => o.po_id).map((o) => o.po_id);
      const [pos, calcs] = await Promise.all([
        poIds.length ? sql`SELECT * FROM purchase_orders WHERE id = ANY(${poIds}::int[])` : [],
        sql`SELECT DISTINCT ON (opportunity_id) opportunity_id, results FROM profit_calcs WHERE deleted_at IS NULL AND opportunity_id IS NOT NULL ORDER BY opportunity_id, created_at DESC`,
      ]);
      const lines = orders.map((o) => {
        const po = pos.find((p) => p.id === o.po_id);
        if (po) {
          const t = poTotals(po);
          return { order: `#${o.id}`, customer: o.customer_name, customer_id: o.customer_id, date: day(o.delivery_date), revenue: t.revenue,
            est_cost: r2(po.est_direct_costs), est_gp: t.estGrossProfit, actual_gp: t.actualGrossProfit, margin: t.actualMarginPct ?? t.estMarginPct, basis: po.actual_direct_costs != null ? "PO actual" : "PO estimate" };
        }
        const c = calcs.find((x) => x.opportunity_id === o.opportunity_id);
        if (c?.results?.marginPct != null) {
          const gp = Number(o.total) * (Number(c.results.marginPct) / 100);
          return { order: `#${o.id}`, customer: o.customer_name, customer_id: o.customer_id, date: day(o.delivery_date), revenue: r2(o.total),
            est_cost: r2(Number(o.total) - gp), est_gp: r2(gp), actual_gp: null, margin: r2(c.results.marginPct), basis: "Profit check" };
        }
        return { order: `#${o.id}`, customer: o.customer_name, customer_id: o.customer_id, date: day(o.delivery_date), revenue: r2(o.total), est_cost: null, est_gp: null, actual_gp: null, margin: null, basis: "No cost estimate" };
      });
      if (key === "gp_order") {
        return { columns: cols("order:Order", "customer:Customer", "date:Date", "revenue:Revenue:$", "est_cost:Est. direct cost:$", "est_gp:Est. gross profit:$", "actual_gp:Actual gross profit:$", "margin:Margin:%", "basis:Basis"),
          rows: lines, note: "Gross profit = revenue before tax minus direct costs. Overheads are not included (that would be net profit)." };
      }
      const byC = {};
      for (const l of lines) {
        const g = (byC[l.customer_id || l.customer] ||= { customer: l.customer, orders: 0, revenue: 0, est_gp: 0, estimated_revenue: 0, unestimated: 0 });
        g.orders++; g.revenue += Number(l.revenue || 0);
        if (l.est_gp != null) { g.est_gp += Number(l.actual_gp ?? l.est_gp); g.estimated_revenue += Number(l.revenue || 0); } else g.unestimated++;
      }
      return { columns: cols("customer:Customer", "orders:Orders:n", "revenue:Revenue:$", "est_gp:Est. gross profit:$", "margin:Margin (estimated orders):%", "unestimated:Orders without estimate:n"),
        rows: Object.values(byC).map((g) => ({ ...g, revenue: r2(g.revenue), est_gp: r2(g.est_gp), margin: pct(g.est_gp, g.estimated_revenue) })).sort((a, b) => b.est_gp - a.est_gp) };
    }
    case "cycle": {
      const rows = await sql`SELECT o.pipeline, COALESCE(NULLIF(o.lead_source,''), 'Not set') AS source, COUNT(*)::int AS won,
          AVG(EXTRACT(EPOCH FROM (o.won_at - o.created_at)) / 86400)::numeric AS avg_days,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (o.won_at - o.created_at)) / 86400)::numeric AS median_days
        FROM opportunities o WHERE o.deleted_at IS NULL AND o.status = 'won' AND o.won_at >= ${fromTs}::timestamptz AND o.won_at < ${toTs}::timestamptz
          AND (${own}::int IS NULL OR o.owner_id = ${own}::int)
        GROUP BY ROLLUP (o.pipeline, 2) ORDER BY o.pipeline NULLS LAST, 2 NULLS FIRST`;
      return { columns: cols("pipeline:Pipeline", "source:Lead source", "won:Deals won:n", "avg_days:Avg days to win:n", "median_days:Median days:n"),
        rows: rows.map((r) => ({ pipeline: r.pipeline ? r.pipeline.toUpperCase() : "All", source: r.source || (r.pipeline ? "All sources" : "All"), won: r.won, avg_days: r2(r.avg_days), median_days: r2(r.median_days) })) };
    }
    case "lost": {
      const rows = await sql`SELECT o.pipeline, COALESCE(NULLIF(o.lost_reason,''), 'Not recorded') AS reason, COUNT(*)::int AS n, COALESCE(SUM(o.value),0)::numeric AS value,
          mode() WITHIN GROUP (ORDER BY h.from_stage) AS usual_stage
        FROM opportunities o LEFT JOIN stage_history h ON h.opportunity_id = o.id AND h.to_stage = 'closed_lost'
        WHERE o.deleted_at IS NULL AND o.status = 'lost' AND o.lost_at >= ${fromTs}::timestamptz AND o.lost_at < ${toTs}::timestamptz AND (${own}::int IS NULL OR o.owner_id = ${own}::int)
        GROUP BY 1, 2 ORDER BY n DESC`;
      return { columns: cols("pipeline:Pipeline", "reason:Reason", "n:Deals:n", "value:Value lost:$", "usual_stage:Usually lost at"),
        rows: rows.map((r) => ({ pipeline: r.pipeline.toUpperCase(), reason: r.reason, n: r.n, value: r2(r.value), usual_stage: r.usual_stage ? stageLabel(r.pipeline, r.usual_stage) : "" })) };
    }
    default:
      return null;
  }
}

/* "key:Label:type" → { key, label, type } ; type: n | $ | % | text */
function cols(...defs) {
  return defs.map((d) => {
    const [key, label, type = "text"] = d.split(":");
    return { key, label, type };
  });
}

/* CSV with spreadsheet-formula injection guarded (a cell starting with = + - @ is prefixed). */
export function toCSV(columns, rows) {
  const esc = (v) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [columns.map((c) => esc(c.label)).join(","), ...rows.map((r) => columns.map((c) => esc(r[c.key])).join(","))].join("\r\n");
}
