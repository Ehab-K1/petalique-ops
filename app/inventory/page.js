import Link from "next/link";
import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import InventoryClient from "@/components/InventoryClient";
import RentalsClient from "@/components/RentalsClient";
import { firstMedia } from "@/lib/media";
import { todayISO, addDays } from "@/lib/dates";
import { getRentalItems } from "@/lib/capacity.js";
import { getRecipes, getVarieties, stemCosts, stemsOnHand, getCosting } from "@/lib/costing.js";
import { recipeCost, norm } from "@/lib/costing-shared.js";
import CostingClient from "@/components/CostingClient";

export const dynamic = "force-dynamic";

const TABS = [["stems", "Stems"], ["costs", "Recipes & costs"], ["rentals", "Rentals"]];

export default async function InventoryPage({ searchParams }) {
  const user = await requireUser();
  const sql = await db();
  const sp = (await searchParams) || {};
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab : "stems";
  const plain = (rows) => JSON.parse(JSON.stringify(rows));

  let body;
  if (tab === "costs") {
    const ready = !!globalThis.__pfSchemaReady8;
    if (!ready) {
      body = <p className="muted">The app is updating. Reload in a minute.</p>;
    } else {
      const [recipes, varieties, costs, onHand, costing, shipments, batches] = await Promise.all([
        getRecipes(sql), getVarieties(sql), stemCosts(sql), stemsOnHand(sql), getCosting(sql),
        sql`SELECT s.*, (SELECT COUNT(*)::int FROM inventory_batches b WHERE b.shipment_id = s.id) AS batches,
              (SELECT COALESCE(SUM(initial_quantity), 0)::int FROM inventory_batches b WHERE b.shipment_id = s.id) AS stems
            FROM shipments s WHERE s.deleted_at IS NULL ORDER BY s.received_date DESC, s.id DESC LIMIT 20`,
        sql`SELECT id, variety, initial_quantity, unit_cost, farm_unit_cost, intake_date::text AS intake_date, shipment_id, source
            FROM inventory_batches WHERE intake_date >= CURRENT_DATE - 45 ORDER BY intake_date DESC, id DESC LIMIT 200`,
      ]);
      const costOf = (name) => costs.get(norm(name)) ?? null;
      const withCost = recipes.map((r) => ({ ...r, ...recipeCost(r, recipes, costOf) }));
      const names = new Set([...varieties.map((v) => v.name), ...batches.map((b) => b.variety)]);
      body = (
        <CostingClient
          recipes={plain(withCost)}
          varieties={plain(varieties.map((v) => ({ ...v, cost: costOf(v.name), on_hand: onHand.get(norm(v.name)) || 0 })))}
          stemNames={[...names].sort((a, b) => a.localeCompare(b))}
          costMap={Object.fromEntries(costs)}
          shipments={plain(shipments)}
          batches={plain(batches)}
          floorPct={costing.floorPct}
        />
      );
    }
  } else if (tab === "rentals") {
    const today = todayISO();
    const ready = !!globalThis.__pfSchemaReady8;
    const [items, bookings, ahead] = ready
      ? await Promise.all([
        getRentalItems(sql, { all: true }),
        sql`SELECT b.id, b.item_id, b.quantity, b.start_date::text AS start_date, b.end_date::text AS end_date, b.status, b.order_id,
              b.out_at, b.back_at, r.name AS item_name, i.number, i.token, i.kind, i.status AS doc_status, i.due_date::text AS due_date,
              COALESCE(o.customer_name, i.customer_name) AS customer_name
            FROM rental_bookings b JOIN rental_items r ON r.id = b.item_id
            LEFT JOIN invoices i ON i.id = b.invoice_id LEFT JOIN orders o ON o.id = b.order_id
            WHERE (b.status IN ('hold', 'booked') AND b.end_date >= ${addDays(today, -14)} AND b.start_date <= ${addDays(today, 120)})
               OR b.status = 'out'
               OR (b.status = 'back' AND b.back_at > now() - interval '7 days')
            ORDER BY b.start_date, b.id`,
        // each piece's next booking, however far ahead
        sql`SELECT item_id, MIN(start_date)::text AS next, COUNT(*)::int AS n FROM rental_bookings
            WHERE status IN ('hold', 'booked', 'out') AND end_date >= ${today} GROUP BY item_id`,
      ])
      : [[], [], []];
    body = <RentalsClient items={plain(items)} bookings={plain(bookings)} ahead={plain(ahead)} today={today} ready={ready} />;
  } else {
    const batches = await sql`
      SELECT * FROM inventory_batches
      ORDER BY (status = 'available') DESC, intake_date ASC, id DESC
      LIMIT 300`;
    const openOrders = await sql`
      SELECT id, customer_name, delivery_date FROM orders
      WHERE status NOT IN ('delivered','picked_up','cancelled') AND deleted_at IS NULL
      ORDER BY delivery_date ASC`;
    const photos = await firstMedia(sql, "inventory", "intake");
    body = (
      <InventoryClient batches={plain(batches)} openOrders={plain(openOrders)} photos={photos}
        canDelete={user.perms?.["records.delete"] !== false} />
    );
  }

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="page-title">Inventory</div>
        <div className="page-sub">
          {tab === "rentals"
            ? "The pieces you lend out: how many you have, when each one is away, and what goes out or comes back this week."
            : tab === "costs"
              ? "What goes into each product, what a stem really costs once freight and customs are in, and what each one costs you to make."
              : "Log intake, watch freshness, and assign stems to orders."}
        </div>
        <nav className="subnav" aria-label="Inventory">
          {TABS.map(([k, label]) => (
            <Link key={k} href={k === "stems" ? "/inventory" : `/inventory?tab=${k}`} className={tab === k ? "on" : ""}
              aria-current={tab === k ? "page" : undefined}>{label}</Link>
          ))}
        </nav>
        {body}
      </div>
    </>
  );
}
