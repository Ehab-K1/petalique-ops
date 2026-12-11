import { db, getBusiness } from "@/lib/db";
import { loadRunByToken, runOpen, runStops } from "@/lib/runs.js";
import { windowOf } from "@/lib/runs-shared.js";
import { isoDate } from "@/lib/dates";
import CourierRun from "@/components/CourierRun";

export const dynamic = "force-dynamic";
export const metadata = { title: "Delivery run", robots: { index: false, follow: false } };

const dayWords = (iso) => {
  const [y, m, d] = isoDate(iso).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
};

/* Public: the courier's run on their phone, opened from the link the studio texted them. */
export default async function CourierRunPage({ params }) {
  const { token } = await params;
  const sql = await db();
  const business = await getBusiness(sql);
  const parts = String(business.name || "").split(" ");
  const brand = (
    <div className="run-brand">
      <span className="name">{parts[0]}</span>
      {parts.length > 1 && <span className="tag">{parts.slice(1).join(" ")}</span>}
    </div>
  );
  const run = globalThis.__pfSchemaReady8 ? await loadRunByToken(sql, token) : null;
  if (!run || !runOpen(run)) {
    return (
      <div className="run-wrap">
        {brand}
        <div className="run-ended">
          <h1>{run ? "This run has ended" : "This link doesn't work"}</h1>
          <p>
            {run ? "Runs close the day after their date." : "It may have been replaced with a new one."}
            {business.phone ? ` If you still have a delivery, call the studio at ${business.phone}.` : " Call the studio if you still have a delivery."}
          </p>
        </div>
      </div>
    );
  }
  const stops = await runStops(sql, [run.id]);
  return (
    <div className="run-wrap">
      {brand}
      <CourierRun
        token={token}
        run={{ name: run.name, day: dayWords(run.run_date), courier: run.courier_name, started: !!run.opened_at }}
        stops={JSON.parse(JSON.stringify(stops.map((s) => ({
          id: s.id, position: s.position, status: s.status, reason: s.reason, note: s.note, done_at: s.done_at,
          name: s.recipient_name || s.customer_name, buyer: s.recipient_name && s.recipient_name !== s.customer_name ? s.customer_name : "",
          phone: s.recipient_phone || s.phone, address: s.address, window: windowOf(s).label,
          notes: String(s.notes || "").split("\n").map((l) => l.trim()).filter((l) => l && !/^Delivery window:/i.test(l) && !/^Store order /i.test(l) && !/^This is a test order/i.test(l)).join("\n"),
          what: String(s.product_types || s.items_desc || "").replace(/\s+/g, " ").slice(0, 160),
          order_status: s.order_status, photo: s.photo_token || "",
        }))))}
        studio={{ name: business.name || "the studio", phone: business.phone || "", address: business.address || "" }}
      />
    </div>
  );
}
