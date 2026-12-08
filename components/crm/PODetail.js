"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { send, newKey, Field, money0 } from "./kit";
import POForm from "./POForm";
import { PO_STATUSES } from "@/lib/crm-constants";
import { fmtDate, money, StatusPill } from "../ui";

const PSTATUS = Object.fromEntries(PO_STATUSES);

export default function PODetail({ po, totals: t, order, invoice, payments, children, sameDay, stock, contract, contracts, opps, agreements, accounts, taxRate, canManage, warnPct }) {
  const router = useRouter();
  const [review, setReview] = useState({ qty: false, capacity: false, inventory: false, pricing: false });
  const [withInvoice, setWithInvoice] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [actual, setActual] = useState(po.actual_direct_costs ?? "");
  const [key] = useState(newKey);

  // pricing check against the account's agreed prices
  const priceIssues = t.lines.map((l) => {
    const ag = agreements.find((a) => a.product.toLowerCase() === String(l.product).toLowerCase());
    if (!ag) return null;
    if (Math.abs(Number(ag.unit_price) - l.unit_price) > 0.005) return `${l.product}: PO says ${money(l.unit_price)}, agreed price is ${money(ag.unit_price)}`;
    if (ag.min_qty && l.qty < ag.min_qty) return `${l.product}: ${l.qty} is below the agreed minimum of ${ag.min_qty}`;
    return null;
  }).filter(Boolean);
  const paid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);

  async function act(body, msg) {
    setBusy(true);
    const r = await send("/api/crm/purchase-orders", "PATCH", { id: po.id, ...body });
    setBusy(false);
    if (r.ok) { toast(typeof msg === "function" ? msg(r.data) : msg); router.refresh(); }
    return r;
  }

  return (
    <>
      <div className="crumbs"><Link href="/crm/contracts?tab=pos">Purchase orders</Link><span>›</span><span>PO {po.po_number || `#${po.id}`}</span></div>
      <div className="detail-head">
        <div>
          <div className="detail-title">PO {po.po_number || `#${po.id}`}
            <span className={"pill " + (po.status === "review" ? "pill-amber" : po.status === "fulfilled" ? "pill-green" : "pill-gold")}>{PSTATUS[po.status]}</span>
            {po.recurrence && <span className="pill pill-gray">Repeats {po.recurrence}</span>}
            {po.parent_id && <Link className="pill pill-gray" href={`/crm/po/${po.parent_id}`}>Recurring from #{po.parent_id}</Link>}
          </div>
          <div className="detail-sub"><Link className="link-green" href={`/crm/accounts/${po.account_id}`}>{po.account_name}</Link> · fulfil {po.fulfilment_date ? fmtDate(po.fulfilment_date) : "—"}{contract ? ` · ${contract.title}` : ""}</div>
        </div>
        <div className="detail-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit</button>
          {po.order_id && po.status === "approved" && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act({ status: "in_production" }, "In production — order moved to Prepping")}>Start production</button>}
          {po.order_id && ["approved", "in_production"].includes(po.status) && <button className="btn btn-sm" disabled={busy} onClick={() => act({ status: "fulfilled" }, "Fulfilled — order marked delivered")}>Mark fulfilled</button>}
          {po.status !== "cancelled" && po.status !== "fulfilled" && <button className="btn btn-danger" disabled={busy} onClick={() => window.confirm("Cancel this PO? Its order (if any) is cancelled too.") && act({ status: "cancelled", stop_recurring: !!po.recurrence }, "PO cancelled")}>Cancel PO</button>}
        </div>
      </div>

      <div className="profile-grid">
        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <div className="card-title">Line items</div>
            <table className="dtable">
              <thead><tr><th>Product</th><th className="num">Qty</th><th className="num">Unit</th><th className="num">Disc.</th><th className="num">Line total</th></tr></thead>
              <tbody>{t.lines.map((l, i) => <tr key={i}><td>{l.product}</td><td className="num">{l.qty}</td><td className="num">{money(l.unit_price)}</td><td className="num">{l.discount_pct ? `${l.discount_pct}%` : "—"}</td><td className="num">{money(l.total)}</td></tr>)}</tbody>
            </table>
            <div className="doc-totals">
              <div className="trow"><span>Subtotal</span><span>{money(t.subtotal)}</span></div>
              {t.delivery > 0 && <div className="trow"><span>Delivery</span><span>{money(t.delivery)}</span></div>}
              <div className="trow"><span>Tax ({Number(po.tax_rate)}%)</span><span>{money(t.tax)}</span></div>
              <div className="trow grand"><span>Total</span><span>{money(t.total)}</span></div>
            </div>
            {po.notes && <p className="muted" style={{ marginTop: 10, whiteSpace: "pre-wrap" }}>{po.notes}</p>}
          </div>

          {!po.order_id && po.status !== "cancelled" && (
            <div className="card">
              <div className="card-title">Review before approving</div>
              <p className="muted" style={{ marginBottom: 10 }}>Approving creates the order on the Orders page{withInvoice ? " and its invoice" : ""}. It can only ever happen once for this PO.</p>
              <label className="check-row"><input type="checkbox" checked={review.qty} onChange={(e) => setReview({ ...review, qty: e.target.checked })} />
                <span><strong>Quantities</strong> match what the client asked for{contract?.min_order_qty ? ` (contract minimum: ${contract.min_order_qty})` : ""}.</span></label>
              <label className="check-row"><input type="checkbox" checked={review.capacity} onChange={(e) => setReview({ ...review, capacity: e.target.checked })} />
                <span><strong>Production capacity</strong> — {sameDay.n} other order{sameDay.n === 1 ? "" : "s"} ({money0(sameDay.v)}) already booked for {po.fulfilment_date ? fmtDate(po.fulfilment_date) : "that day"}.</span></label>
              <label className="check-row"><input type="checkbox" checked={review.inventory} onChange={(e) => setReview({ ...review, inventory: e.target.checked })} />
                <span><strong>Inventory</strong> — {stock.length ? `${stock.reduce((s, x) => s + x.qty, 0)} stems on hand across ${stock.length} varieties` : "nothing logged in Inventory"}; order the rest from the wholesaler in time.</span></label>
              <label className="check-row"><input type="checkbox" checked={review.pricing} onChange={(e) => setReview({ ...review, pricing: e.target.checked })} />
                <span><strong>Pricing</strong> — {priceIssues.length ? <span style={{ color: "var(--rust)" }}>{priceIssues.join("; ")}</span> : agreements.length ? "matches the agreed account prices." : "no agreed prices on file for this account."}
                  {t.estMarginPct != null && t.estMarginPct < warnPct ? <span style={{ color: "var(--rust)" }}> Est. margin {t.estMarginPct}% is under {warnPct}%.</span> : null}</span></label>
              <label className="check-row" style={{ marginTop: 6 }}><input type="checkbox" checked={withInvoice} onChange={(e) => setWithInvoice(e.target.checked)} /><span>Create the invoice now (line by line from this PO)</span></label>
              <button className="btn" style={{ marginTop: 10 }} disabled={busy || !Object.values(review).every(Boolean)}
                onClick={() => act({ approve: true, review, create_invoice: withInvoice, idempotency_key: key },
                  (d) => `Approved — order #${d.orderId}${d.invoiceNumber ? ` and ${d.invoiceNumber}` : ""} created`)}>
                Approve PO
              </button>
            </div>
          )}

          {(po.recurrence || po.parent_id) && (
            <div className="card">
              <div className="card-title">Recurring schedule <span className="spacer" />
                {po.recurrence && !po.parent_id && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act({ generate: true, days: 42 }, (d) => d.created ? `${d.created} upcoming PO${d.created === 1 ? "" : "s"} created for review` : "Already up to date — nothing duplicated")}>Generate next 6 weeks</button>}
              </div>
              <div className="muted" style={{ marginBottom: 8 }}>Future orders are created as “Needs review” drafts 3 weeks ahead (daily), never twice for the same date.</div>
              {children.length === 0 ? <div className="muted">No occurrences generated yet.</div> : children.map((c) => (
                <Link key={c.id} href={`/crm/po/${c.id}`} className="row row-link" style={{ display: "flex", padding: "5px 0" }}>
                  <div className="row-main"><div className="row-title">{fmtDate(c.fulfilment_date)}</div></div>
                  <span className={"pill " + (c.status === "review" ? "pill-amber" : c.status === "fulfilled" ? "pill-green" : "pill-gray")}>{PSTATUS[c.status]}</span>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <div className="card-title">Profit</div>
            <dl className="kv">
              <dt>Revenue (pre-tax)</dt><dd>{money(t.revenue)}</dd>
              <dt>Est. direct costs</dt><dd>{money(po.est_direct_costs)}</dd>
              <dt>Est. gross profit</dt><dd>{money(t.estGrossProfit)}{t.estMarginPct != null ? ` · ${t.estMarginPct}%` : ""}</dd>
              <dt>Actual gross profit</dt><dd>{t.actualGrossProfit == null ? <span className="muted">enter actual costs</span> : `${money(t.actualGrossProfit)} · ${t.actualMarginPct}%`}</dd>
            </dl>
            <div className="inline-form" style={{ marginTop: 10 }}>
              <Field label="Actual direct costs ($)"><input type="number" min="0" step="0.01" value={actual} onChange={(e) => setActual(e.target.value)} /></Field>
              <button className="btn btn-ghost btn-sm" style={{ flex: "0 0 auto" }} onClick={() => act({ actuals: true, actual_direct_costs: actual }, "Actual costs saved")}>Save</button>
            </div>
            <div className="field-hint">Gross profit only — overheads are not included.</div>
          </div>
          <div className="card">
            <div className="card-title">Order, invoice &amp; payment</div>
            {!order && <div className="muted">Created when the PO is approved.</div>}
            {order && (
              <Link href={`/orders/${order.id}`} className="row row-link" style={{ display: "flex", padding: "6px 0" }}>
                <div className="row-main"><div className="row-title">Order #{order.id} · {money(order.total)}</div><div className="row-sub">{fmtDate(order.delivery_date)} · payment {order.payment_status}</div></div>
                <StatusPill status={order.status} />
              </Link>
            )}
            {invoice ? (
              <Link href={`/invoices?open=${invoice.id}`} className="row row-link" style={{ display: "flex", padding: "6px 0" }}>
                <div className="row-main"><div className="row-title">{invoice.number} · {money(invoice.total)}</div><div className="row-sub">{invoice.status} · due {invoice.due_date ? fmtDate(invoice.due_date) : "—"}</div></div>
              </Link>
            ) : order && <button className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} disabled={busy} onClick={() => act({ invoice: true }, (d) => `${d.invoiceNumber} created`)}>Create invoice</button>}
            {order && <div className="pay-progress"><div className="pay-progress-track"><div className="pay-progress-fill" style={{ width: `${Math.min(100, (paid / Math.max(1, Number(t.total))) * 100)}%` }} /></div>
              <div className="pay-progress-labels"><span>{money(paid)} collected</span><span>{money(Math.max(0, t.total - paid))} outstanding</span></div></div>}
            {po.approved_at && <div className="field-hint" style={{ marginTop: 8 }}>Approved by {po.approved_by_name} on {fmtDate(po.approved_at)}</div>}
          </div>
        </div>
      </div>
      {editing && <POForm po={po} accounts={accounts} contracts={contracts} opps={opps} agreements={agreements} taxRate={taxRate} onClose={() => setEditing(false)} />}
    </>
  );
}
