import { Fragment } from "react";
import { db, invoiceTotals, getBusiness } from "@/lib/db";
import { fmtDateLong, money, BloomMark } from "@/components/ui";
import { PrintButton } from "@/components/client";
import DocActions from "@/components/DocActions";
import { linkContext, settleCheckout, cardPaidThroughLink } from "@/lib/payments/flow.js";
import { retrieveCheckoutSession, stripeConfig } from "@/lib/payments/stripe.js";
import { SESSION_ID } from "@/lib/payments/math.js";
import { money as fmtMoney } from "@/lib/payments/format.js";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const business = await getBusiness();
  return { title: `${business.name} — Document` };
}

/* "December 9, 2026 at 2:14 p.m." in the studio's time zone */
function signedWhen(ts) {
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("en-CA", { timeZone: "America/Toronto", month: "long", day: "numeric", year: "numeric" });
  const time = d.toLocaleTimeString("en-CA", { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit" });
  return `${day} at ${time}`;
}

export default async function PublicInvoicePage({ params, searchParams }) {
  const { token } = await params;
  const sp = (await searchParams) || {};
  const sql = await db();
  const business = await getBusiness(sql);
  let rows = await sql`SELECT * FROM invoices WHERE token = ${token} AND deleted_at IS NULL`;
  let inv = rows[0];

  // Back from Stripe: if its notification hasn't arrived yet, ask Stripe directly (with the secret key)
  // and record the payment now. Recording is keyed on Stripe's reference, so the notification
  // arriving later changes nothing.
  const returnedSession = typeof sp.paid === "string" && SESSION_ID.test(sp.paid) ? sp.paid : "";
  if (inv && returnedSession && globalThis.__pfSchemaReady7 && stripeConfig().ready) {
    try {
      const [row] = await sql`SELECT id, status FROM checkout_sessions WHERE id = ${returnedSession} AND invoice_id = ${inv.id}`;
      if (row?.status === "open") {
        const session = await retrieveCheckoutSession(row.id);
        await settleCheckout(sql, session);
        rows = await sql`SELECT * FROM invoices WHERE token = ${token} AND deleted_at IS NULL`;
        inv = rows[0];
      }
    } catch (err) {
      console.error("checkout return check failed", err);
    }
  }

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

  // signing and card payment (v7); without it the link is the read-only document it always was
  let act = null;
  if (globalThis.__pfSchemaReady7) {
    try {
      const ctx = await linkContext(sql, inv);
      const { state, settings, abilities, signature } = ctx;
      const showSignature = isQuote && signature && !signature.erased_at
        && (inv.status === "accepted" || (inv.status === "signed" && state.signatureValid));
      // the terms a client sees: the ones they signed, or today's when they're about to sign
      const termsText = showSignature ? signature.terms_text : (state.phase === "sign" ? settings.terms : "");
      let notice = "";
      if (returnedSession) {
        const done = state.phase === "booked" || state.phase === "paid";
        const [row] = await sql`SELECT status FROM checkout_sessions WHERE id = ${returnedSession} AND invoice_id = ${inv.id}`;
        notice = row?.status === "paid" || done ? "paid" : row ? "confirming" : "";
      } else if (sp.cancelled) {
        notice = "cancelled";
      }
      const cardPaid = isQuote ? await cardPaidThroughLink(sql, inv.id) : 0;
      act = {
        state, abilities, notice,
        terms: String(termsText || "").split("\n").map((x) => x.trim()).filter(Boolean),
        signedBy: showSignature ? { name: signature.signer_name, when: signedWhen(signature.signed_at) } : null,
        paidText: cardPaid > 0 ? `Deposit of ${fmtMoney(cardPaid)} paid by card.` : "",
      };
    } catch (err) {
      console.error("link actions unavailable", err);
    }
  }
  const phase = act?.state.phase || "view";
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
      <div className="no-print doc-topbar">
        {phase === "sign" && <a className="doc-jump" href="#sign">Ready to book? Sign at the bottom of the quote</a>}
        {phase === "pay" && <a className="doc-jump" href="#sign">Signed. Pay the deposit at the bottom to hold your date</a>}
        {phase === "pay_balance" && <a className="doc-jump" href="#pay">Pay this invoice by card at the bottom</a>}
        {phase === "booked" && act?.state.canPayBalance && <a className="doc-jump" href="#pay">Pay the balance by card at the bottom</a>}
        <span className="spacer" />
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
          {isQuote && phase === "booked" && (
            <div style={{ marginTop: 6 }}><span className="pill pill-green">BOOKED</span></div>
          )}
          {isQuote && (phase === "pay" || phase === "awaiting") && (
            <div style={{ marginTop: 6 }}><span className="pill pill-amber">SIGNED · DEPOSIT DUE</span></div>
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

        {act && act.terms.length > 0 && (
          <div className="doc-terms">
            <div className="doc-steps-title">Booking terms</div>
            {act.terms.map((line, i) => <p key={i}>{line}</p>)}
          </div>
        )}

        {act?.signedBy && (
          <div className="doc-signed">
            <div className="doc-signed-name">{act.signedBy.name}</div>
            <div className="doc-signed-line">Signed online by {act.signedBy.name} on {act.signedBy.when}</div>
          </div>
        )}

        {act && (
          <DocActions
            token={inv.token}
            phase={phase}
            fingerprint={act.state.fingerprint}
            deposit={act.state.deposit}
            depositDue={act.state.depositDue}
            balance={act.state.balance}
            cards={act.abilities.cards}
            business={business.name || "the studio"}
            hasTerms={act.terms.length > 0}
            needsResign={act.state.needsResign}
            notice={act.notice}
            paidText={act.paidText}
            paid={act.state.paid}
            balanceDue={act.state.balanceDue ? fmtDateLong(act.state.balanceDue) : ""}
            canPayBalance={act.state.canPayBalance}
            invoiceExists={!!act.state.invoiceExists}
          />
        )}

        <div className="doc-foot">
          {business.invoice_footer}
          {isQuote ? " · This quotation is not a receipt of payment." : ""}
        </div>
      </div>
    </div>
  );
}
