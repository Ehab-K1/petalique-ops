import { db, getBusiness } from "@/lib/db";
import { todayISO, addDays, isoDate } from "@/lib/dates";
import { windowOf } from "@/lib/runs-shared.js";

export const dynamic = "force-dynamic";

/*
 * Public, by link: the studio's calendar for one person's calendar app. Deliveries,
 * pickups, booked events and rentals going out and coming back, from a month ago
 * to six months ahead. The link is that person's; turning it off in Account stops it.
 */
const esc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const fold = (line) => {
  // lines over 75 octets continue on the next line after a space
  const out = [];
  let rest = line;
  while (Buffer.byteLength(rest, "utf8") > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut), "utf8") > 75) cut--;
    out.push(rest.slice(0, cut));
    rest = ` ${rest.slice(cut)}`;
  }
  out.push(rest);
  return out.join("\r\n");
};
const day = (iso) => isoDate(iso).replace(/-/g, "");
const nextDay = (iso) => day(addDays(isoDate(iso), 1));
const stampNow = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

function event({ uid, date, time = "", minutes = 30, summary, description = "", location = "", url = "" }) {
  const lines = ["BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${stampNow()}`];
  const hm = String(time).match(/^(\d{1,2}):(\d{2})/);
  if (hm) {
    const start = `${day(date)}T${hm[1].padStart(2, "0")}${hm[2]}00`;
    const endMin = Number(hm[1]) * 60 + Number(hm[2]) + minutes;
    const end = `${day(date)}T${String(Math.floor(endMin / 60) % 24).padStart(2, "0")}${String(endMin % 60).padStart(2, "0")}00`;
    lines.push(`DTSTART;TZID=America/Toronto:${start}`, `DTEND;TZID=America/Toronto:${end}`);
  } else {
    lines.push(`DTSTART;VALUE=DATE:${day(date)}`, `DTEND;VALUE=DATE:${nextDay(date)}`, "TRANSP:TRANSPARENT");
  }
  lines.push(`SUMMARY:${esc(summary)}`);
  if (description) lines.push(`DESCRIPTION:${esc(description)}`);
  if (location) lines.push(`LOCATION:${esc(location)}`);
  if (url) lines.push(`URL:${url}`);
  lines.push("END:VEVENT");
  return lines.map(fold).join("\r\n");
}

export async function GET(request, { params }) {
  const { token } = await params;
  const clean = String(token || "").replace(/\.ics$/, "");
  const sql = await db();
  if (!globalThis.__pfSchemaReady8 || !/^[A-Za-z0-9_-]{24,64}$/.test(clean)) return new Response("Not found", { status: 404 });
  const [user] = await sql`SELECT id, name, active FROM users WHERE calendar_token = ${clean}`;
  if (!user || user.active === false) return new Response("Not found", { status: 404 });

  const business = await getBusiness(sql);
  const origin = /^https?:\/\//.test(process.env.APP_URL || "") ? String(process.env.APP_URL).replace(/\/+$/, "") : new URL(request.url).origin;
  const from = addDays(todayISO(), -31);
  const to = addDays(todayISO(), 184);
  const [orders, rentals] = await Promise.all([
    sql`SELECT id, customer_name, recipient_name, delivery_date::text AS d, delivery_time, notes, address, fulfillment_type, status,
          items_desc, product_types, external_name
        FROM orders WHERE delivery_date BETWEEN ${from} AND ${to} AND deleted_at IS NULL AND status <> 'cancelled'
        ORDER BY delivery_date, id LIMIT 2000`,
    sql`SELECT b.id, b.start_date::text AS s, b.end_date::text AS e, b.quantity, b.status, r.name, o.customer_name, b.order_id
        FROM rental_bookings b JOIN rental_items r ON r.id = b.item_id LEFT JOIN orders o ON o.id = b.order_id
        WHERE b.status IN ('booked', 'out') AND b.end_date >= ${from} AND b.start_date <= ${to}
        ORDER BY b.start_date LIMIT 1000`,
  ]);

  const host = new URL(origin).host;
  const events = [];
  for (const o of orders) {
    const pickup = o.fulfillment_type === "pickup";
    const who = o.recipient_name || o.customer_name;
    const done = ["delivered", "picked_up"].includes(o.status) ? " (done)" : "";
    const w = windowOf(o).label;
    events.push(event({
      uid: `order-${o.id}@${host}`, date: o.d, time: o.delivery_time,
      summary: `${pickup ? "Pickup" : "Delivery"}: ${who}${done}`,
      description: [String(o.product_types || o.items_desc || "").slice(0, 300), w && !/^\d/.test(o.delivery_time || "") ? `Window: ${w}` : "", `${origin}/orders/${o.id}`].filter(Boolean).join("\n"),
      location: pickup ? "" : o.address, url: `${origin}/orders/${o.id}`,
    }));
  }
  for (const b of rentals) {
    const what = `${b.quantity > 1 ? `${b.quantity} × ` : ""}${b.name}`;
    const forWho = b.customer_name ? ` (${b.customer_name})` : "";
    events.push(event({ uid: `rental-out-${b.id}@${host}`, date: b.s, summary: `Rental out: ${what}${forWho}`, url: b.order_id ? `${origin}/orders/${b.order_id}` : "" }));
    events.push(event({ uid: `rental-back-${b.id}@${host}`, date: b.e, summary: `Rental back: ${what}${forWho}`, url: b.order_id ? `${origin}/orders/${b.order_id}` : "" }));
  }

  const body = [
    "BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:-//${esc(business.name || "Studio")}//Studio calendar//EN`,
    "CALSCALE:GREGORIAN", "METHOD:PUBLISH", fold(`X-WR-CALNAME:${esc(business.name || "Studio")}`), "X-WR-TIMEZONE:America/Toronto",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
    "BEGIN:VTIMEZONE", "TZID:America/Toronto",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "TZNAME:EDT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "TZNAME:EST", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
    "END:VTIMEZONE",
    ...events,
    "END:VCALENDAR",
  ].join("\r\n");
  return new Response(`${body}\r\n`, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `inline; filename="${String(business.name || "studio").replace(/[^\w -]/g, "").trim() || "studio"}.ics"`,
      "cache-control": "private, max-age=300",
      "x-robots-tag": "noindex",
    },
  });
}
