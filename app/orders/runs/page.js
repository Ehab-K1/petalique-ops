import { headers } from "next/headers";
import Link from "next/link";
import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db, getBusiness } from "@/lib/db";
import { todayISO, isoDate, addDays } from "@/lib/dates";
import { runStops } from "@/lib/runs.js";
import RunsClient from "@/components/RunsClient";

export const dynamic = "force-dynamic";

async function origin() {
  if (/^https?:\/\//.test(process.env.APP_URL || "")) return String(process.env.APP_URL).replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/* Orders → Delivery runs: a day's deliveries put into runs, each with a link for its courier. */
export default async function RunsPage({ searchParams }) {
  const user = await requireUser();
  const sql = await db();
  const sp = (await searchParams) || {};
  const today = todayISO();
  const date = isoDate(sp.date) || today;
  const plain = (x) => JSON.parse(JSON.stringify(x));

  if (!globalThis.__pfSchemaReady8) {
    return (
      <>
        <Nav user={user} />
        <div className="page"><div className="page-title">Delivery runs</div><p className="muted">The app is updating. Reload in a minute.</p></div>
      </>
    );
  }

  const [deliveries, runs, week, business] = await Promise.all([
    sql`SELECT id, customer_name, recipient_name, phone, recipient_phone, address, delivery_time, notes, items_desc, product_types,
          status, external_name, card_message <> '' AS has_card
        FROM orders WHERE delivery_date = ${date} AND deleted_at IS NULL AND COALESCE(fulfillment_type, 'delivery') = 'delivery'
          AND status <> 'cancelled'
        ORDER BY id`,
    sql`SELECT r.*, u.name AS created_by_name FROM delivery_runs r LEFT JOIN users u ON u.id = r.created_by
        WHERE r.run_date = ${date} AND r.deleted_at IS NULL ORDER BY r.id`,
    sql`SELECT delivery_date::text AS d, COUNT(*)::int AS n FROM orders
        WHERE delivery_date BETWEEN ${addDays(date, -3)} AND ${addDays(date, 10)} AND deleted_at IS NULL
          AND COALESCE(fulfillment_type, 'delivery') = 'delivery' AND status NOT IN ('cancelled')
        GROUP BY delivery_date`,
    getBusiness(sql),
  ]);
  const stops = await runStops(sql, runs.map((r) => r.id));
  const onRun = new Set(stops.filter((s) => s.status === "pending" || s.status === "delivered").map((s) => s.order_id));
  const counts = Object.fromEntries(week.map((w) => [w.d.slice(0, 10), w.n]));

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="page-title">Delivery runs</div>
        <div className="page-sub">
          Put the day's deliveries into runs and text each courier their link. They mark each stop delivered, with a photo at
          the door, or say why they couldn't. <Link className="link-green" href="/orders">Back to orders</Link>
        </div>
        <RunsClient
          date={date}
          today={today}
          counts={counts}
          deliveries={plain(deliveries.map((o) => ({ ...o, on_run: onRun.has(o.id) })))}
          runs={plain(runs)}
          stops={plain(stops)}
          base={await origin()}
          studio={{ name: business.name || "", address: business.address || "" }}
        />
      </div>
    </>
  );
}
