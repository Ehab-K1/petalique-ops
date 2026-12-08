import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { can } from "@/lib/permissions";
import { plain } from "@/lib/crm-queries";
import { SalesSubNav } from "@/components/crm/kit";
import Retention from "@/components/crm/Retention";
import { todayISO, nextOccurrence, addDays } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function RetentionPage() {
  const user = await requireUser();
  const sql = await db();
  const __today = todayISO(); // studio-local date (the database clock is UTC)
  const crm = await getCrmSettings(sql);
  const today = todayISO();
  // one row per customer with order history + consent state (CASL: implied consent
  // lasts 2 years from a purchase, 6 months from an inquiry; express until withdrawn)
  const customers = await sql`
    WITH o AS (
      SELECT customer_id, COUNT(*)::int AS n, SUM(total)::numeric AS ltv, MIN(delivery_date) AS first_d, MAX(delivery_date) AS last_d,
             bool_or(occasion ILIKE '%valentine%' OR to_char(delivery_date, 'MM-DD') BETWEEN '02-07' AND '02-15') AS valentine,
             bool_or(occasion ILIKE '%mother%' OR to_char(delivery_date, 'MM-DD') BETWEEN '05-01' AND '05-14') AS mothers,
             string_agg(DISTINCT NULLIF(occasion, ''), ', ') AS occasions_bought
      FROM orders WHERE deleted_at IS NULL AND status <> 'cancelled' AND customer_id IS NOT NULL GROUP BY customer_id
    )
    SELECT c.id, c.name, c.phone, c.email, c.type, c.category, c.preferred_channel, c.consent_type, c.consent_date,
           c.birthday, c.anniversary, c.occasions, c.owner_id,
           COALESCE(o.n, 0) AS n, COALESCE(o.ltv, 0) AS ltv, o.first_d, o.last_d, o.valentine, o.mothers, o.occasions_bought,
           CASE
             WHEN COALESCE(c.consent_type,'none') = 'unsubscribed' THEN 'opted_out'
             WHEN c.consent_type = 'express' THEN 'ok'
             WHEN o.last_d >= ${__today}::date - interval '2 years' THEN 'ok'
             WHEN c.consent_type = 'implied' AND c.consent_date >= ${__today}::date - interval '6 months' THEN 'ok'
             ELSE 'expired'
           END AS consent_state,
           (SELECT COUNT(*)::int FROM opportunities op WHERE op.customer_id = c.id AND op.status = 'open' AND op.deleted_at IS NULL) AS open_deals
    FROM customers c LEFT JOIN o ON o.customer_id = c.id
    WHERE c.deleted_at IS NULL`;

  const lapsed = [];
  for (const c of customers) {
    if (!c.n || !c.last_d) continue;
    const last = new Date(c.last_d);
    const days = Math.floor((Date.now() - last.getTime()) / 86400000);
    const span = c.n > 1 && c.first_d ? (last - new Date(c.first_d)) / 86400000 / (c.n - 1) : null;
    const threshold = span ? Math.max(60, span * 1.5) : 120;
    if (days > threshold) lapsed.push({ ...c, days_since: days, usual_gap: span ? Math.round(span) : null });
  }
  lapsed.sort((a, b) => Number(b.ltv) - Number(a.ltv));

  const occ = [];
  for (const c of customers) {
    const list = [["Birthday", c.birthday], ["Anniversary", c.anniversary], ...((c.occasions || []).map((o) => [o.label, o.date]))];
    for (const [label, md] of list) {
      const when = nextOccurrence(md, today);
      if (when && when <= addDays(today, 30)) occ.push({ ...c, occasion_label: label, occasion_date: when });
    }
  }
  occ.sort((a, b) => a.occasion_date.localeCompare(b.occasion_date));

  const vip = customers.filter((c) => c.category === "vip" || Number(c.ltv) >= Number(crm.vip_lifetime_value)).sort((a, b) => Number(b.ltv) - Number(a.ltv));
  const valentines = customers.filter((c) => c.valentine);
  const mothers = customers.filter((c) => c.mothers);
  const nurture = await sql`SELECT DISTINCT ON (cu.id) cu.id, cu.name, cu.phone, cu.email, cu.consent_type, cu.owner_id, o.title, o.stage, o.lost_reason, o.updated_at,
      CASE WHEN COALESCE(cu.consent_type,'none') = 'unsubscribed' THEN 'opted_out' WHEN cu.consent_type = 'express' THEN 'ok' ELSE 'check' END AS consent_state
    FROM opportunities o JOIN customers cu ON cu.id = o.customer_id
    WHERE o.deleted_at IS NULL AND o.pipeline = 'b2c' AND (o.status = 'nurture' OR (o.status = 'lost' AND o.lost_at < now() - interval '60 days'))
    ORDER BY cu.id, o.updated_at DESC`;

  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1240 }}>
        <div className="page-title">Retention &amp; re-engagement</div>
        <div className="page-sub">Who to bring back, and when. Opted-out customers are never included; anyone whose CASL consent has lapsed is flagged so you phone rather than email.</div>
        <SalesSubNav canTeam={can(user, "crm.team", crm)} />
        <Retention lists={plain({ lapsed, occ, vip, valentines, mothers, nurture })} canExport={can(user, "crm.export", crm)} />
      </div>
    </>
  );
}
