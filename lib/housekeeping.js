import { getCrmSettings } from "./db";
import { leadFromWebOrder } from "./crm";
import { todayISO, addDays, nextOccurrence, isoDate, mothersDay } from "./dates";
import { queueBalanceReminders, processOutbox } from "./email/outbox.js";
import { syncRentalBookings } from "./capacity.js";

/*
 * Scheduled upkeep. Every job is idempotent — guarded by a unique dedupe_key
 * on tasks, a unique (parent_id, fulfilment_date) on recurring POs, or a
 * status check — so running it twice (cron + lazy trigger, two instances,
 * a retry) never creates duplicates.
 *
 * Runs from the daily Vercel cron and, as a fallback, lazily at most once an
 * hour when someone has the app open.
 */
export async function runHousekeeping(sql, { force = false, source } = {}) {
  if (!force) {
    await sql`INSERT INTO settings (key, value, updated_at) VALUES ('housekeeping', '{}', now() - interval '2 hours')
      ON CONFLICT (key) DO NOTHING`;
    const claim = await sql`UPDATE settings SET updated_at = now()
      WHERE key = 'housekeeping' AND updated_at < now() - interval '1 hour' RETURNING key`;
    if (!claim.length) return { skipped: true };
  }
  const crm = await getCrmSettings(sql);
  const today = todayISO();
  const out = {};
  const step = async (name, fn) => {
    try { out[name] = await fn(); } catch (e) { console.error(`housekeeping ${name} failed`, e); out[name] = "error"; }
  };

  await step("firstRunBackfill", async () => {
    // Once, after v4 goes live: bring existing data into the CRM.
    const claim = await sql`INSERT INTO settings (key, value) VALUES ('v4_backfill', ${JSON.stringify({ at: new Date().toISOString() })})
      ON CONFLICT (key) DO NOTHING RETURNING key`;
    if (!claim.length) return 0;
    // 1. open web-form inquiries from the last 60 days appear in the B2C pipeline (no cadence — they're not new)
    const open = await sql`SELECT id FROM orders o WHERE o.deleted_at IS NULL AND o.source = 'webform' AND o.status = 'pending'
      AND o.created_at >= now() - interval '60 days'
      AND NOT EXISTS (SELECT 1 FROM opportunities p WHERE p.source_order_id = o.id OR p.order_id = o.id)`;
    for (const o of open) await leadFromWebOrder(sql, { ...crm, auto_enroll_webform: false }, o.id, {});
    // 2. customer categories from order history (manual categories are never overwritten)
    await sql`UPDATE customers c SET category = CASE
        WHEN c.type = 'wholesale' THEN 'wholesale'
        WHEN c.type IN ('corporate','venue') THEN 'corporate'
        WHEN c.type = 'planner' THEN 'event_planner'
        WHEN s.ltv >= ${Number(crm.vip_lifetime_value) || 1500} OR s.n >= 6 THEN 'vip'
        WHEN s.n >= 2 THEN 'returning' ELSE 'new' END
      FROM (SELECT customer_id, COUNT(*)::int AS n, COALESCE(SUM(total),0) AS ltv FROM orders
            WHERE deleted_at IS NULL AND status <> 'cancelled' AND customer_id IS NOT NULL GROUP BY customer_id) s
      WHERE s.customer_id = c.id AND c.category IS NULL`;
    // 3. CASL: customers who ticked "email me" on the web form gave express consent
    await sql`UPDATE customers c SET consent_type = 'express', consent_date = x.d
      FROM (SELECT customer_id, MIN(created_at)::date AS d FROM orders WHERE marketing_optin AND customer_id IS NOT NULL GROUP BY customer_id) x
      WHERE x.customer_id = c.id AND COALESCE(c.consent_type, 'none') = 'none'`;
    return open.length;
  });

  // Quote expiry is derived from its valid-until date when displayed, not written
  // back — so nothing here changes how existing quotes look in the ops app.

  await step("idempotencyCleanup", async () => {
    const r = await sql`DELETE FROM idempotency_keys WHERE created_at < now() - interval '7 days' RETURNING key`;
    return r.length;
  });

  await step("cadencesCompleted", async () => {
    const r = await sql`UPDATE cadence_enrollments e SET status = 'completed', updated_at = now()
      WHERE e.status = 'active' AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.enrollment_id = e.id AND t.status IN ('open','paused'))
      RETURNING id`;
    return r.length;
  });

  await step("occasions", async () => {
    if (!crm.occasion_reminders) return 0;
    const lead = Math.max(1, Number(crm.occasion_lead_days) || 10);
    const custs = await sql`SELECT id, name, owner_id, birthday, anniversary, occasions FROM customers
      WHERE deleted_at IS NULL AND COALESCE(consent_type,'none') <> 'unsubscribed'
        AND (COALESCE(birthday,'') <> '' OR COALESCE(anniversary,'') <> '' OR jsonb_array_length(COALESCE(occasions,'[]'::jsonb)) > 0)`;
    const rows = [];
    for (const c of custs) {
      const list = [["Birthday", c.birthday], ["Anniversary", c.anniversary], ...((c.occasions || []).map((o) => [o.label, o.date]))];
      for (const [label, md] of list) {
        const when = nextOccurrence(md, today);
        if (!when || when > addDays(today, lead)) continue;
        rows.push({
          title: `${label} on ${new Date(when + "T00:00:00").toLocaleDateString("en-CA", { month: "short", day: "numeric" })} — reach out to ${c.name}`,
          due: addDays(when, -lead) < today ? today : addDays(when, -lead),
          customer_id: c.id, assignee: c.owner_id, key: `occ:${c.id}:${String(label).toLowerCase().slice(0, 30)}:${when}`,
        });
      }
    }
    if (!rows.length) return 0;
    const r = await sql`INSERT INTO tasks (title, type, due_date, priority, assignee_id, customer_id, dedupe_key)
      SELECT x.title, 'occasion', x.due::date, 'medium', x.assignee, x.customer_id, x.key
      FROM json_to_recordset(${JSON.stringify(rows)}::json) AS x(title text, due text, customer_id int, assignee int, key text)
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`;
    return r.length;
  });

  await step("contracts", async () => {
    await sql`UPDATE contracts SET status = 'expired', updated_at = now()
      WHERE status IN ('active','renewal_due') AND end_date IS NOT NULL AND end_date < ${today}::date AND deleted_at IS NULL`;
    await sql`UPDATE contracts SET status = 'renewal_due', updated_at = now()
      WHERE status = 'active' AND COALESCE(renewal_date, end_date) <= ${addDays(today, 45)}::date AND deleted_at IS NULL`;
    const r = await sql`INSERT INTO tasks (title, type, due_date, priority, assignee_id, account_id, contract_id, dedupe_key)
      SELECT 'Renewal due — ' || c.title || ' (' || a.name || ')', 'contract_renewal',
             GREATEST(COALESCE(c.renewal_date, c.end_date) - 30, ${today}::date), 'high', COALESCE(c.manager_id, a.owner_id),
             c.account_id, c.id, 'renew:' || c.id || ':' || COALESCE(c.renewal_date, c.end_date)
      FROM contracts c JOIN accounts a ON a.id = c.account_id
      WHERE c.deleted_at IS NULL AND c.status IN ('active','renewal_due')
        AND COALESCE(c.renewal_date, c.end_date) BETWEEN ${today}::date AND ${addDays(today, 45)}::date
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`;
    return r.length;
  });

  await step("recurringPOs", async () => {
    // Next occurrences of every live recurring PO, up to 3 weeks ahead, as drafts awaiting review.
    const parents = await sql`SELECT * FROM purchase_orders
      WHERE deleted_at IS NULL AND parent_id IS NULL AND COALESCE(recurrence,'') <> ''
        AND status IN ('approved','in_production','fulfilled') AND fulfilment_date IS NOT NULL`;
    let n = 0;
    for (const p of parents) n += await generateOccurrences(sql, p, addDays(today, 21));
    return n;
  });

  await step("poReminders", async () => {
    const r1 = await sql`INSERT INTO tasks (title, type, due_date, priority, assignee_id, account_id, po_id, dedupe_key)
      SELECT 'Review recurring PO for ' || a.name || ' — ' || to_char(p.fulfilment_date, 'Mon DD'), 'delivery',
             GREATEST(p.fulfilment_date - 5, ${today}::date), 'high', a.owner_id, p.account_id, p.id, 'po-review:' || p.id
      FROM purchase_orders p JOIN accounts a ON a.id = p.account_id
      WHERE p.deleted_at IS NULL AND p.status = 'review'
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`;
    const r2 = await sql`INSERT INTO tasks (title, type, due_date, priority, assignee_id, account_id, po_id, order_id, dedupe_key)
      SELECT 'Delivery for ' || a.name || ' (PO ' || COALESCE(NULLIF(p.po_number,''), p.id::text) || ')', 'delivery',
             GREATEST(p.fulfilment_date - 1, ${today}::date), 'high', a.owner_id, p.account_id, p.id, p.order_id, 'po-deliv:' || p.id
      FROM purchase_orders p JOIN accounts a ON a.id = p.account_id
      WHERE p.deleted_at IS NULL AND p.status IN ('approved','in_production')
        AND p.fulfilment_date BETWEEN ${today}::date AND ${addDays(today, 2)}::date
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`;
    const r3 = await sql`INSERT INTO tasks (title, type, due_date, priority, assignee_id, account_id, customer_id, dedupe_key)
      SELECT 'Payment overdue — ' || i.number || ' (' || i.customer_name || ')', 'payment', ${today}::date, 'high',
             a.owner_id, a.id, i.customer_id, 'pay:' || i.id || ':' || i.due_date
      FROM invoices i
      JOIN purchase_orders p ON p.invoice_id = i.id
      JOIN accounts a ON a.id = p.account_id
      WHERE i.deleted_at IS NULL AND i.kind = 'invoice' AND i.status IN ('draft','sent','partial')
        AND i.due_date IS NOT NULL AND i.due_date < ${today}::date
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`;
    return r1.length + r2.length + r3.length;
  });

  await step("seasonal", async () => {
    // Valentine's and Mother's Day: one prep task for the team, 3 weeks out.
    const y = Number(today.slice(0, 4));
    const events = [];
    for (const yr of [y, y + 1]) {
      events.push(["Valentine's Day", `${yr}-02-14`], ["Mother's Day", mothersDay(yr)]);
    }
    let n = 0;
    for (const [label, date] of events) {
      const start = addDays(date, -21);
      if (today < start || today > date) continue;
      const r = await sql`INSERT INTO tasks (title, type, due_date, priority, dedupe_key, notes)
        VALUES (${`${label} campaign — contact last year's buyers (Retention → ${label})`}, 'occasion', ${start}::date, 'high',
                ${`season:${label}:${date}`}, 'Open Sales Overview → Retention for the list of past buyers who can be contacted.')
        ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`;
      n += r.length;
    }
    return n;
  });

  await step("retention", async () => {
    // privacy: keep sign-in records 24 months (long enough to investigate an incident),
    // ended sessions 90 days, throttle counters 2 days
    const a = await sql`DELETE FROM auth_events WHERE created_at < now() - interval '24 months' RETURNING id`;
    const s = await sql`DELETE FROM sessions WHERE (revoked_at IS NOT NULL AND revoked_at < now() - interval '90 days')
      OR expires_at < now() - interval '90 days' RETURNING id`;
    const h = await sql`DELETE FROM rate_hits WHERE window_start < now() - interval '2 days' RETURNING key`;
    let w = [];
    if (globalThis.__pfSchemaReady7) {
      // Stripe notifications are only needed to spot repeats; the payments themselves stay
      w = await sql`DELETE FROM webhook_events WHERE received_at < now() - interval '90 days' RETURNING id`;
      await sql`UPDATE checkout_sessions SET status = 'expired' WHERE status = 'open' AND expires_at < now() - interval '1 hour'`;
    }
    return a.length + s.length + h.length + w.length;
  });

  // v8: client emails. Balance reminders are queued once per stage; what's due goes out,
  // scheduled ones (reminders, review requests) only in the daytime.
  if (globalThis.__pfSchemaReady8) {
    await step("balanceReminders", async () => queueBalanceReminders(sql, today));
    // rented pieces held by quotes that ran out, or were closed or deleted, go free
    await step("rentalHolds", async () => {
      const stale = await sql`SELECT DISTINCT b.invoice_id FROM rental_bookings b JOIN invoices i ON i.id = b.invoice_id
        WHERE b.status = 'hold' AND (i.due_date < ${today}::date OR i.deleted_at IS NOT NULL OR i.status IN ('declined', 'void', 'expired'))`;
      for (const r of stale) await syncRentalBookings(sql, r.invoice_id);
      return stale.length;
    });
    await step("emails", async () => {
      const r = await processOutbox(sql, { limit: 60 });
      // the outbox keeps a year of history; bodies are never stored, only who and when
      await sql`DELETE FROM email_outbox WHERE created_at < now() - interval '13 months'`;
      return r.sent;
    });
  }

  // remembered for Settings → System health ("last upkeep ran …")
  try {
    await sql`INSERT INTO settings (key, value, updated_at)
      VALUES ('housekeeping_last', ${JSON.stringify({ at: new Date().toISOString(), source: source || (force ? "cron" : "app"), result: out })}, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  } catch { /* never fail upkeep over a status note */ }
  return out;
}

const STEP_DAYS = { weekly: 7, biweekly: 14 };

export function nextDate(iso, recurrence) {
  if (STEP_DAYS[recurrence]) return addDays(iso, STEP_DAYS[recurrence]);
  if (recurrence === "monthly") {
    const [y, m, d] = iso.split("-").map(Number);
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return isoDate(new Date(Date.UTC(y, m, Math.min(d, last))));
  }
  return null;
}

/* Create the recurring PO's future occurrences up to `until` — never twice for the same date. */
export async function generateOccurrences(sql, parent, until) {
  let d = isoDate(parent.fulfilment_date);
  const end = parent.recurrence_end ? isoDate(parent.recurrence_end) : null;
  const dates = [];
  for (let i = 0; i < 60; i++) {
    d = nextDate(d, parent.recurrence);
    if (!d || d > until || (end && d > end)) break;
    dates.push(d);
  }
  if (!dates.length) return 0;
  const r = await sql`INSERT INTO purchase_orders (po_number, account_id, contract_id, opportunity_id, items, tax_rate, delivery_cost,
      fulfilment_date, est_direct_costs, status, parent_id, notes, created_by)
    SELECT ${parent.po_number || ""}, ${parent.account_id}, ${parent.contract_id}, ${parent.opportunity_id}, ${JSON.stringify(parent.items)},
      ${parent.tax_rate}, ${parent.delivery_cost}, d::date, ${parent.est_direct_costs}, 'review', ${parent.id},
      ${`Recurring ${parent.recurrence} order generated from PO #${parent.id}`}, ${parent.created_by}
    FROM unnest(${dates}::text[]) AS d
    ON CONFLICT (parent_id, fulfilment_date) WHERE parent_id IS NOT NULL DO NOTHING
    RETURNING id`;
  return r.length;
}
