import { headers } from "next/headers";
import { db, getBusiness } from "@/lib/db";
import { fmtDateLong } from "@/components/ui";
import { firstNameOf } from "@/lib/names";

export const dynamic = "force-dynamic";

async function load(token) {
  if (!token || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const sql = await db();
  const rows = await sql`SELECT m.id, m.kind, m.caption, m.entity, m.entity_id, m.width, m.height, m.created_at,
      o.customer_name, o.delivery_date, o.fulfillment_type, o.occasion
    FROM media m
    LEFT JOIN orders o ON m.entity = 'order' AND o.id = m.entity_id
    WHERE m.token = ${token} AND m.deleted_at IS NULL`;
  return { m: rows[0] || null, business: await getBusiness(sql) };
}

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

function headline(m) {
  if (m.kind === "delivery" && m.entity === "order") {
    const who = firstNameOf(m.customer_name);
    if (m.fulfillment_type === "pickup") return who ? `${who}'s order` : "Your order";
    return who ? `Delivered for ${who}` : "Your flowers were delivered";
  }
  if (m.kind === "reference") return "Design reference";
  return "A photo for you";
}

export async function generateMetadata({ params }) {
  const { token } = await params;
  const data = await load(token);
  if (!data?.m) return { title: "Photo not found" };
  const base = await origin();
  const title = `${headline(data.m)} — ${data.business.name}`;
  const image = `${base}/api/public/media/${token}`;
  return {
    title,
    description: data.m.caption || `A photo from ${data.business.name}.`,
    openGraph: { title, description: data.m.caption || `A photo from ${data.business.name}.`, images: [{ url: image, width: data.m.width || undefined, height: data.m.height || undefined }] },
    twitter: { card: "summary_large_image", title, images: [image] },
    robots: { index: false, follow: false },
  };
}

export default async function SharedPhotoPage({ params }) {
  const { token } = await params;
  const data = await load(token);
  const business = data?.business || { name: "" };
  const parts = String(business.name || "").split(" ");
  const brand = (
    <div className="doc-brand-center" style={{ marginBottom: 22 }}>
      <div className="name">{parts[0]}</div>
      {parts.length > 1 && <div className="tag">{parts.slice(1).join(" ")}</div>}
    </div>
  );
  if (!data?.m) {
    return (
      <div className="shared-wrap">
        {brand}
        <div className="shared-card" style={{ textAlign: "center", padding: 36 }}>
          <p style={{ fontWeight: 600, marginBottom: 6 }}>This photo isn't available any more.</p>
          <p className="muted">If you were expecting one, reply to the message it came in{business.phone ? ` or call ${business.phone}` : ""}.</p>
        </div>
      </div>
    );
  }
  const m = data.m;
  const when = fmtDateLong(new Date(m.created_at).toLocaleDateString("en-CA", { timeZone: "America/Toronto" }));
  return (
    <div className="shared-wrap">
      {brand}
      <figure className="shared-card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/public/media/${token}`} alt={m.caption || headline(m)} width={m.width || undefined} height={m.height || undefined} />
        <figcaption>
          <div className="shared-title">{headline(m)}</div>
          <div className="shared-sub">{[m.occasion, when].filter(Boolean).join(" · ")}</div>
          {m.caption && <p className="shared-caption">{m.caption}</p>}
        </figcaption>
      </figure>
      <div className="shared-foot">
        <a href={`/api/public/media/${token}`} download={`${(business.name || "photo").replace(/\s+/g, "-")}.jpg`}>Save photo</a>
        {business.phone && <a href={`tel:${String(business.phone).replace(/[^\d+]/g, "")}`}>{business.phone}</a>}
        {business.email && <a href={`mailto:${business.email}`}>{business.email}</a>}
      </div>
    </div>
  );
}
