import Link from "next/link";
import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PrintButton } from "@/components/client";
import { BRAND } from "@/lib/brand";
import { isoDate, todayISO, shortDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

const PER_SHEET = 10;

/* type size by length, so a long message still fits a 3.5 × 2 in card */
function sizeClass(text) {
  const n = String(text || "").length;
  if (n <= 70) return "m-lg";
  if (n <= 140) return "m-md";
  if (n <= 230) return "m-sm";
  return "m-xs";
}

/*
 * Enclosure cards for a day's orders, ten to a letter sheet. The "Avery" layout
 * lines up with business-card stock that has ten 3.5 × 2 in cards per page
 * (Avery 5371 / 8371 and their store-brand twins); "plain" prints cut lines.
 */
export default async function CardsPage({ searchParams }) {
  const user = await requireUser();
  const sql = await db();
  const sp = (await searchParams) || {};
  const ids = String(sp.ids || "").split(",").map((x) => parseInt(x, 10)).filter((n) => Number.isFinite(n)).slice(0, 200);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(sp.date || "")) ? sp.date : ids.length ? "" : todayISO();
  const layout = sp.layout === "plain" ? "plain" : "avery";
  const showBrand = sp.brand !== "0";
  const showFor = sp.for !== "0";

  let rows = [];
  if (globalThis.__pfSchemaReady8) {
    rows = ids.length
      ? await sql`SELECT id, customer_name, recipient_name, card_message, delivery_date, delivery_time, external_name FROM orders
          WHERE id = ANY(${ids}::int[]) AND deleted_at IS NULL AND card_message <> '' ORDER BY delivery_date, delivery_time, id`
      : await sql`SELECT id, customer_name, recipient_name, card_message, delivery_date, delivery_time, external_name FROM orders
          WHERE delivery_date = ${date}::date AND deleted_at IS NULL AND status <> 'cancelled' AND card_message <> ''
          ORDER BY delivery_time, id`;
  }
  const sheets = [];
  for (let i = 0; i < rows.length; i += PER_SHEET) sheets.push(rows.slice(i, i + PER_SHEET));

  const q = (patch) => {
    const p = new URLSearchParams();
    const merged = { date, ids: ids.join(","), layout, brand: showBrand ? "" : "0", for: showFor ? "" : "0", ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `/orders/cards?${p.toString()}`;
  };

  return (
    <>
      <div className="no-print"><Nav user={user} /></div>
      <div className="page cards-page">
        <div className="no-print">
          <div className="crumbs"><Link href="/orders">Orders</Link><span>›</span><span>Cards</span></div>
          <div className="page-title">Cards to print</div>
          <div className="page-sub">
            {ids.length
              ? `${rows.length} card${rows.length === 1 ? "" : "s"} for the order${ids.length === 1 ? "" : "s"} you picked.`
              : `${rows.length} card message${rows.length === 1 ? "" : "s"} for ${shortDate(date)}. Orders without a message aren't listed.`}
          </div>
          <form className="toolbar cards-toolbar" action="/orders/cards" method="get">
            <label className="field inline">
              <span>Day</span>
              <input type="date" name="date" defaultValue={date} />
            </label>
            <label className="field inline">
              <span>Paper</span>
              <select name="layout" defaultValue={layout}>
                <option value="avery">Business-card sheets, 10 per page</option>
                <option value="plain">Plain paper with cut lines</option>
              </select>
            </label>
            {!showBrand && <input type="hidden" name="brand" value="0" />}
            {!showFor && <input type="hidden" name="for" value="0" />}
            <button className="btn btn-ghost btn-sm" type="submit">Show</button>
            <span style={{ marginLeft: "auto" }} />
            <Link className="link-btn" href={q({ brand: showBrand ? "0" : "" })}>{showBrand ? `Leave off the ${BRAND.name} name` : `Add the ${BRAND.name} name`}</Link>
            <Link className="link-btn" href={q({ for: showFor ? "0" : "" })}>{showFor ? "Leave off who it's for" : "Show who it's for"}</Link>
            {rows.length > 0 && <PrintButton label={`Print ${rows.length} card${rows.length === 1 ? "" : "s"}`} />}
          </form>
          {layout === "avery" && rows.length > 0 && (
            <p className="muted cards-hint">
              Print at 100% (not "fit to page"). Check one sheet on plain paper first: hold it against the card stock to the light.
            </p>
          )}
          {rows.length === 0 && <div className="empty">No card messages here. Card messages come from the store's "Card message" field, or the order form.</div>}
        </div>

        {sheets.map((sheet, si) => (
          <section className={`card-sheet ${layout}`} key={si} aria-label={`Sheet ${si + 1}`}>
            {sheet.map((o) => (
              <article className="enc-card" key={o.id}>
                {showFor && (o.recipient_name || o.customer_name) && (
                  <div className="enc-for">For {o.recipient_name || o.customer_name}</div>
                )}
                <div className={`enc-msg ${sizeClass(o.card_message)}`}>{o.card_message}</div>
                <div className="enc-foot">
                  {showBrand ? (
                    <span className="enc-brand"><span className="n">{BRAND.name}</span><span className="s">{BRAND.sub}</span></span>
                  ) : <span />}
                  <span className="enc-ref">{o.external_name || `No. ${o.id}`} · {shortDate(isoDate(o.delivery_date))}</span>
                </div>
              </article>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}
