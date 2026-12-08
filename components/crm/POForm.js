"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";
import { send, Opt, Field } from "./kit";
import { RECURRENCES } from "@/lib/crm-constants";
import { poTotals } from "@/lib/pricing";
import { money } from "../ui";

/* Create / edit a purchase order. Agreed account prices pre-fill as you pick products. */
export default function POForm({ po, accounts, contracts, opps, agreements, taxRate, presetAccount, onClose }) {
  const router = useRouter();
  const [f, setF] = useState(() => po ? {
    ...po, fulfilment_date: po.fulfilment_date ? String(po.fulfilment_date).slice(0, 10) : "",
    recurrence_end: po.recurrence_end ? String(po.recurrence_end).slice(0, 10) : "",
    items: (po.items || []).map((i) => ({ ...i })), actual_direct_costs: po.actual_direct_costs ?? "",
  } : {
    po_number: "", account_id: presetAccount || "", contract_id: "", opportunity_id: "", fulfilment_date: "",
    items: [{ product: "", qty: 1, unit_price: "", discount_pct: "" }], tax_rate: taxRate, delivery_cost: "",
    est_direct_costs: "", actual_direct_costs: "", recurrence: "", recurrence_end: "", notes: "",
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const acctPrices = agreements.filter((a) => String(a.account_id) === String(f.account_id));
  const t = poTotals(f);

  function setItem(i, patch) {
    const items = f.items.map((it, j) => (j === i ? { ...it, ...patch } : it));
    // agreed price fills in automatically for a known product
    if (patch.product !== undefined) {
      const ag = acctPrices.find((a) => a.product.toLowerCase() === String(patch.product).toLowerCase());
      if (ag && !items[i].unit_price) items[i] = { ...items[i], unit_price: Number(ag.unit_price), discount_pct: Number(ag.discount_pct) || "" };
    }
    setF({ ...f, items });
  }

  async function save(e) {
    e.preventDefault();
    const r = po ? await send("/api/crm/purchase-orders", "PATCH", { ...f, id: po.id, edit: true }) : await send("/api/crm/purchase-orders", "POST", f);
    if (r.ok) {
      toast(po ? "PO saved" : "PO logged — review it, then approve to create the order");
      router.refresh();
      onClose(r.data);
    }
  }

  return (
    <Modal title={po ? `Edit PO ${po.po_number || `#${po.id}`}` : "Log a purchase order"} onClose={() => onClose()}>
      <form className="stack" onSubmit={save}>
        <div className="form-grid-2">
          <Field label="Business account"><select value={f.account_id} disabled={!!po} onChange={set("account_id")} required><Opt blank="Choose…" pairs={accounts.map((a) => [a.id, a.name])} /></select></Field>
          <Field label="Their PO number"><input value={f.po_number} onChange={set("po_number")} placeholder="e.g. 4500012345" /></Field>
          <Field label="Contract"><select value={f.contract_id || ""} onChange={set("contract_id")}><Opt blank="None" pairs={contracts.filter((c) => String(c.account_id) === String(f.account_id)).map((c) => [c.id, c.title])} /></select></Field>
          <Field label="Sales deal"><select value={f.opportunity_id || ""} disabled={!!po} onChange={set("opportunity_id")}><Opt blank="None" pairs={opps.filter((o) => !f.account_id || String(o.account_id) === String(f.account_id)).map((o) => [o.id, o.title])} /></select></Field>
          <Field label="Fulfilment date"><input type="date" value={f.fulfilment_date} onChange={set("fulfilment_date")} required /></Field>
          <Field label="Repeats"><select value={f.recurrence || ""} disabled={!!po?.parent_id} onChange={set("recurrence")}><Opt pairs={RECURRENCES} /></select></Field>
          {f.recurrence && <Field label="Repeat until (optional)"><input type="date" value={f.recurrence_end} onChange={set("recurrence_end")} /></Field>}
        </div>
        <div className="form-section">Line items {acctPrices.length > 0 && <span className="muted" style={{ textTransform: "none", letterSpacing: 0 }}>— agreed prices fill in automatically</span>}</div>
        <table className="li-table">
          <thead><tr><th>Product</th><th style={{ width: 70 }}>Qty</th><th style={{ width: 100 }}>Unit $</th><th style={{ width: 70 }}>Disc %</th><th style={{ width: 90 }} className="num">Line</th><th /></tr></thead>
          <tbody>
            {f.items.map((it, i) => (
              <tr key={i}>
                <td><input list={`pf-ag-${f.account_id}`} value={it.product} onChange={(e) => setItem(i, { product: e.target.value })} required /></td>
                <td><input type="number" min="0" value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value })} /></td>
                <td><input type="number" min="0" step="0.01" value={it.unit_price} onChange={(e) => setItem(i, { unit_price: e.target.value })} /></td>
                <td><input type="number" min="0" max="100" value={it.discount_pct} onChange={(e) => setItem(i, { discount_pct: e.target.value })} /></td>
                <td className="num" style={{ fontSize: 12.5 }}>{money(t.lines[i]?.total || 0)}</td>
                <td><button type="button" className="btn btn-danger" onClick={() => setF({ ...f, items: f.items.filter((_, j) => j !== i) })} aria-label="Remove line">✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <datalist id={`pf-ag-${f.account_id}`}>{acctPrices.map((a) => <option key={a.product} value={a.product}>{money(a.unit_price)}</option>)}</datalist>
        <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setF({ ...f, items: [...f.items, { product: "", qty: 1, unit_price: "", discount_pct: "" }] })}>+ Line</button>
        <div className="form-grid-2">
          <Field label="Delivery charge ($)"><input type="number" min="0" step="0.01" value={f.delivery_cost} onChange={set("delivery_cost")} /></Field>
          <Field label="Tax rate (%)"><input type="number" min="0" step="0.01" value={f.tax_rate} onChange={set("tax_rate")} /></Field>
          <Field label="Estimated direct costs ($)" hint="Flowers, materials, labour, delivery — from the profit calculator"><input type="number" min="0" step="0.01" value={f.est_direct_costs} onChange={set("est_direct_costs")} /></Field>
          {po && <Field label="Actual direct costs ($)" hint="Fill in after fulfilment"><input type="number" min="0" step="0.01" value={f.actual_direct_costs} onChange={set("actual_direct_costs")} /></Field>}
        </div>
        <div className="doc-totals" style={{ maxWidth: "none" }}>
          <div className="trow"><span>Subtotal</span><span>{money(t.subtotal)}</span></div>
          {t.delivery > 0 && <div className="trow"><span>Delivery</span><span>{money(t.delivery)}</span></div>}
          <div className="trow"><span>Tax</span><span>{money(t.tax)}</span></div>
          <div className="trow grand"><span>Total</span><span>{money(t.total)}</span></div>
          <div className="trow"><span className="muted">Est. gross profit (before tax)</span><span>{money(t.estGrossProfit)}{t.estMarginPct != null ? ` · ${t.estMarginPct}%` : ""}</span></div>
        </div>
        <Field label="Notes"><textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
        <button className="btn">{po ? "Save PO" : "Log PO"}</button>
      </form>
    </Modal>
  );
}
