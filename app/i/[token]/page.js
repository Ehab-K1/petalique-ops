import { Fragment } from "react";
import { db, invoiceTotals, getBusiness } from "@/lib/db";
import { fmtDateLong, money, BloomMark } from "@/components/ui";
import { PrintButton } from "@/components/client";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const business = await getBusiness();
  return { title: `${business.name} — Document` };
}

export default async function PublicInvoicePage({ params }) {
  const { token } = await params;
  const sql = await db();
  const business = await getBusiness(sql);
  const rows = await sql`SELECT * FROM invoices WHERE token = ${token} AND deleted_at IS NULL`;
  const inv = rows[0];

  if (!inv) {
    return (
      <div className="doc-wrap">
        <div className="doc" style={{ textAlign: "center" }}>
          <BloomMark size={40} />
          <h2 style={{ fontFamily: "var(--font-display)", color: "var(--green)", margin: "12px 0 6px" }}>
            Document not found
          </h2>
          <p className="muted">This link may have been removed. Please contact {business.name}.</p>
        </div>
      </div>
    );
  }

  const items = Array.isArray(inv.items) ? inv.items : [];
  const t = invoiceTotals(inv);
  const isQuote = inv.kind === "quote";
  const depositPct = Number(inv.deposit_pct) || 0;
  const depositAmt = depositPct > 0 ? t.total * (depositPct / 100) : 0;
  const steps = String(inv.notes || "").split("\n").map((s) => s.trim()).filter(Boolean);
  let photos = [];
  try {
    photos = await sql`SELECT token, caption, width, height FROM media
      WHERE entity = 'invoice' AND entity_id = ${inv.id} AND on_document = true AND token IS NOT NULL AND deleted_at IS NULL
      ORDER BY created_at ASC, id ASC`;
  } catch { /* photos arrive with the v5 migration */ }

  // group consecutive items sharing the same section label under one divider row
  // (e.g. "Friday, August 7, 2026" / "Saturday, August 8, 2026")
  const groups = [];
  for (const it of items) {
    const sec = String(it.section || "").trim();
    const last = groups[groups.length - 1];
    if (last && last.section === sec) {
      last.rows.push(it);
    } else {
      groups.push({ section: sec, rows: [it] });
    }
  }

  return (
    <div className="doc-wrap">
      <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginBottom: 14 }}>
        <PrintButton />
      </div>

      <div className="doc">
        <div className="doc-brand-center">
          <div className="name">{String(business.name || "").split(" ")[0]}</div>
          {String(business.name || "").split(" ").length > 1 && <div className="tag">{String(business.name).split(" ").slice(1).join(" ")}</div>}
          {business.tagline && <div className="doc-tagline">{business.tagline}</div>}
          <div className="contact">{[business.email, business.phone].filter(Boolean).join(" | ")}</div>
          {business.address && <div className="contact">{business.address}</div>}
          {business.hst_number && <div className="contact">HST registration {business.hst_number}</div>}
        </div>

        <hr className="doc-rule" />

        <div className="doc-kind-center">
          <div className="k">{isQuote ? "Quotation" : "Invoice"}</div>
          <div className="n">{inv.number}</div>
          {inv.status === "paid" && !isQuote && (
            <div style={{ marginTop: 6 }}><span className="pill pill-green">PAID</span></div>
          )}
          {inv.status === "partial" && !isQuote && (
            <div style={{ marginTop: 6 }}><span className="pill pill-amber">PARTIALLY PAID</span></div>
          )}
        </div>

        <div className="doc-meta">
          <div>
            <h4>{isQuote ? "Prepared for" : "Billed to"}</h4>
            <div className="who">{inv.customer_name}</div>
            {inv.customer_phone && <div className="line">Phone: {inv.customer_phone}</div>}
            {inv.customer_email && <div className="line">{inv.customer_email}</div>}
          </div>
          <div style={{ textAlign: "right" }}>
            <h4>Details</h4>
            <div className="line">Date prepared: {fmtDateLong(inv.issue_date)}</div>
            {inv.event_date && <div className="line">Event date(s): {inv.event_date}</div>}
            {inv.due_date && (
              <div className="line">
                {isQuote ? "Valid until" : "Due"}: {fmtDateLong(inv.due_date)}
              </div>
            )}
            {inv.order_id && <div className="line">Order ref: #{inv.order_id}</div>}
            {inv.customer_address && (
              <>
                <h4 style={{ marginTop: 12 }}>Delivery address</h4>
                <div className="line">{inv.customer_address}</div>
              </>
            )}
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Item description</th>
              <th style={{ textAlign: "right", width: 60 }}>Qty</th>
              <th style={{ textAlign: "right", width: 100 }}>Unit price</th>
              <th style={{ textAlign: "right", width: 110 }}>Total</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g, gi) => (
              <Fragment key={gi}>
                {g.section && (
                  <tr className="doc-section-row"><td colSpan={4}>{g.section}</td></tr>
                )}
                {g.rows.map((it, i) => (
                  <tr key={i}>
                    <td>
                      <div className="item-name">{it.name ?? it.desc}</div>
                      {it.detail && <div className="item-detail">{it.detail}</div>}
                    </td>
                    <td style={{ textAlign: "right" }}>{it.qty}</td>
                    <td style={{ textAlign: "right" }}>{money(it.price)}</td>
                    <td style={{ textAlign: "right" }}>{money((Number(it.qty) || 0) * (Number(it.price) || 0))}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>

        <div className="doc-totals">
          <div className="trow"><span>Subtotal</span><span>{money(t.subtotal)}</span></div>
          {t.discount > 0 && <div className="trow"><span>Discount</span><span>−{money(t.discount)}</span></div>}
          <div className="trow"><span>Tax ({Number(inv.tax_rate) || 0}%)</span><span>{money(t.tax)}</span></div>
          <div className="trow grand"><span>{isQuote ? "Estimated total" : "Total"}</span><span>{money(t.total)}</span></div>
          {depositPct > 0 && (
            <div className="trow deposit">
              <span>{depositPct}% deposit to secure date</span><span>{money(depositAmt)}</span>
            </div>
          )}
        </div>

        {photos.length > 0 && (
          <>
            <div className="doc-steps-title" style={{ marginTop: 26 }}>{isQuote ? "The look we're planning" : "Photos"}</div>
            <div className="doc-photos">
              {photos.map((ph) => (
                <figure key={ph.token}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <a href={`/api/public/media/${ph.token}`} target="_blank" rel="noreferrer">
                    <img src={`/api/public/media/${ph.token}?v=thumb`} alt={ph.caption || "Reference photo"} loading="lazy" />
                  </a>
                  {ph.caption && <figcaption>{ph.caption}</figcaption>}
                </figure>
              ))}
            </div>
          </>
        )}

        {steps.length > 0 && (
          <div className="doc-steps">
            <div className="doc-steps-title">Booking &amp; Next Steps</div>
            <ol>
              {steps.map((s, i) => <li key={i}>{s}</li>)}
            </ol>
          </div>
        )}

        <div className="doc-foot">
          {business.invoice_footer}
          {isQuote ? " · This quotation is not a receipt of payment." : ""}
        </div>
      </div>
    </div>
  );
}
