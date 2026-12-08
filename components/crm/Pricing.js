"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { send, Opt, Field, money0 } from "./kit";
import { calculate } from "@/lib/pricing";
import { fmtDate, money } from "../ui";

/* Sensible starting points for a Mississauga studio — editable, just a head start. */
const PRESETS = {
  retail: { label: "Retail bouquet", qty: 1, unit_price: 85, flower_cost: 24, packaging_cost: 5, labour_cost: 12, material_cost: 2, delivery_cost: 15, wastage_pct: 12 },
  event: { label: "Event centrepieces", qty: 20, unit_price: 95, flower_cost: 30, packaging_cost: 2, labour_cost: 18, material_cost: 6, delivery_cost: 120, wastage_pct: 15 },
  corporate: { label: "Weekly lobby arrangement", qty: 4, unit_price: 140, flower_cost: 42, packaging_cost: 0, labour_cost: 20, material_cost: 5, delivery_cost: 20, wastage_pct: 10 },
  wholesale: { label: "Wholesale stems (bunch)", qty: 50, unit_price: 18, flower_cost: 9.5, packaging_cost: 0.5, labour_cost: 1, material_cost: 0, delivery_cost: 40, wastage_pct: 8 },
};
const BLANK = { qty: "", unit_price: "", flower_cost: "", packaging_cost: "", labour_cost: "", material_cost: "", delivery_cost: "", wastage_pct: "", discount_pct: "", discount_amount: "", other_cost: "" };

export default function Pricing({ opp, calcs, agreements, accounts, opps, catalog, quotes = [], pos = [], settings, canEditPrices }) {
  const router = useRouter();
  const [tab, setTab] = useState("calc");
  const [kind, setKind] = useState(opp?.pipeline === "b2b" ? "corporate" : "retail");
  const [label, setLabel] = useState(opp ? `${opp.title}` : PRESETS.retail.label);
  const [inp, setInp] = useState(() => ({ ...BLANK, ...strip(PRESETS[opp?.pipeline === "b2b" ? "corporate" : "retail"]), ...(opp?.value ? { unit_price: "" } : {}) }));
  const [tiers, setTiers] = useState([{ min_qty: 25, discount_pct: 5 }, { min_qty: 50, discount_pct: 10 }]);
  const [target, setTarget] = useState(settings.target);
  const [link, setLink] = useState(opp ? String(opp.id) : "");
  const [quoteLink, setQuoteLink] = useState("");
  const [poLink, setPoLink] = useState("");
  const [ag, setAg] = useState(null);

  const r = useMemo(() => calculate(inp, { targetMarginPct: target, warnMarginPct: settings.warn, tiers }), [inp, target, tiers, settings.warn]);
  const set = (k) => (e) => setInp({ ...inp, [k]: e.target.value });

  function preset(k) {
    setKind(k);
    setInp({ ...BLANK, ...strip(PRESETS[k]) });
    if (!opp) setLabel(PRESETS[k].label);
  }

  async function save() {
    const res = await send("/api/crm/pricing", "POST", { inputs: inp, tiers, label, order_kind: kind, opportunity_id: link || null, invoice_id: quoteLink || null, po_id: poLink || null });
    if (res.ok) { toast(link || quoteLink || poLink ? "Saved and linked" : "Calculation saved"); router.refresh(); }
  }
  async function saveAgreement(e) {
    e.preventDefault();
    const res = await send("/api/crm/pricing", ag.id ? "PATCH" : "POST", { ...ag, agreement: true });
    if (res.ok) { toast("Agreed price saved"); setAg(null); router.refresh(); }
  }

  const num = (k, lbl, hint, step = "0.01") => (
    <Field label={lbl} hint={hint}><input type="number" inputMode="decimal" min="0" step={step} value={inp[k]} onChange={set(k)} /></Field>
  );

  return (
    <>
      <div className="tabs">
        <button className={"tab" + (tab === "calc" ? " on" : "")} onClick={() => setTab("calc")}>Calculator</button>
        <button className={"tab" + (tab === "saved" ? " on" : "")} onClick={() => setTab("saved")}>Saved checks ({calcs.length})</button>
        <button className={"tab" + (tab === "agreements" ? " on" : "")} onClick={() => setTab("agreements")}>Account pricing agreements ({agreements.length})</button>
      </div>

      {tab === "calc" && (
        <div className="calc-grid">
          <div className="card stack">
            <div className="chip-group">
              {Object.entries(PRESETS).map(([k, p]) => <button key={k} type="button" className={"chip" + (kind === k ? " on" : "")} onClick={() => preset(k)}>{k[0].toUpperCase() + k.slice(1)}</button>)}
            </div>
            <div className="form-grid-2">
              <Field label="Product or bouquet type">
                <input list="pf-catalog" value={label} onChange={(e) => setLabel(e.target.value)} />
                <datalist id="pf-catalog">{catalog.map((c) => <option key={c.name} value={c.name} />)}</datalist>
              </Field>
              <Field label="Save against a deal (optional)">
                <select value={link} onChange={(e) => setLink(e.target.value)}><option value="">—</option><Opt pairs={opps.map((o) => [String(o.id), o.title])} /></select>
              </Field>
              <Field label="…or a quote (optional)">
                <select value={quoteLink} onChange={(e) => setQuoteLink(e.target.value)}><option value="">—</option><Opt pairs={quotes.map((q) => [String(q.id), `${q.number} — ${q.customer_name}`])} /></select>
              </Field>
              <Field label="…or a purchase order (optional)">
                <select value={poLink} onChange={(e) => setPoLink(e.target.value)}><option value="">—</option><Opt pairs={pos.map((p) => [String(p.id), `PO ${p.po_number || `#${p.id}`} — ${p.name}`])} /></select>
              </Field>
            </div>
            <div className="form-section">Order</div>
            <div className="form-grid-2">
              {num("qty", "Quantity", null, "1")}
              {num("unit_price", "Selling price per unit ($, before tax)", opp?.value ? `Deal value is ${money(opp.value)}` : null)}
            </div>
            <div className="form-section">Direct costs per unit</div>
            <div className="form-grid-2">
              {num("flower_cost", "Flowers & greenery")}
              {num("wastage_pct", "Estimated wastage (% of flowers)", "Stems lost in conditioning / unsold", "1")}
              {num("packaging_cost", "Packaging (wrap, box, ribbon)")}
              {num("labour_cost", "Labour (design time × hourly rate)")}
              {num("material_cost", "Other materials (foam, vessels, mechanics)")}
            </div>
            <div className="form-section">Per order</div>
            <div className="form-grid-2">
              {num("delivery_cost", "Delivery cost (driver, fuel, parking)")}
              {num("other_cost", "Other direct order costs (rentals, setup)")}
              {num("discount_pct", "Discount (%)", null, "1")}
              {num("discount_amount", "Discount ($ off the order)")}
            </div>
            <div className="form-section">Volume discount tiers</div>
            {tiers.map((t, i) => (
              <div className="form-grid-2" key={i}>
                <Field label="From quantity"><input type="number" min="1" value={t.min_qty} onChange={(e) => { const x = [...tiers]; x[i] = { ...t, min_qty: e.target.value }; setTiers(x); }} /></Field>
                <Field label="Discount (%)"><input type="number" min="0" max="100" value={t.discount_pct} onChange={(e) => { const x = [...tiers]; x[i] = { ...t, discount_pct: e.target.value }; setTiers(x); }} /></Field>
              </div>
            ))}
            <div className="quick-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTiers([...tiers, { min_qty: (Number(tiers.at(-1)?.min_qty) || 0) + 50, discount_pct: (Number(tiers.at(-1)?.discount_pct) || 0) + 5 }])}>+ Tier</button>
              {tiers.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTiers(tiers.slice(0, -1))}>Remove last tier</button>}
            </div>
          </div>

          <div className="stack" style={{ gap: 14, position: "sticky", top: 70 }}>
            <div className="card calc-out">
              <div className="card-title">Estimated gross profit</div>
              {r.errors.map((e) => <div key={e} className="calc-warning calc-danger">{e}</div>)}
              {r.warnings.map((w) => <div key={w.text} className={"calc-warning" + (w.level === "danger" ? " calc-danger" : "")} style={w.level === "info" ? { background: "var(--bg)", color: "var(--ink-soft)" } : undefined}>{w.text}</div>)}
              <div className="trow"><span>Revenue before sales tax</span><strong>{money(r.revenue)}</strong></div>
              {r.discount > 0 && <div className="trow"><span className="muted">incl. discount</span><span>−{money(r.discount)}</span></div>}
              <div className="trow"><span>Cost of goods + direct fulfilment</span><span>{money(r.cogs)}</span></div>
              {r.wastageCost > 0 && <div className="trow"><span className="muted">incl. wastage allowance</span><span>{money(r.wastageCost)}</span></div>}
              <div className="trow big"><span>Gross profit</span><span style={{ color: r.grossProfit < 0 ? "var(--rust)" : "var(--green-dark)" }}>{money(r.grossProfit)}</span></div>
              <div className="trow"><span>Gross margin</span><strong style={{ color: r.marginPct != null && r.marginPct < settings.warn ? "var(--rust)" : undefined }}>{r.marginPct == null ? "—" : `${r.marginPct.toFixed(1)}%`}</strong></div>
              <div className="trow"><span>Profit per unit</span><span>{r.profitPerUnit == null ? "—" : money(r.profitPerUnit)}</span></div>
              <div className="trow"><span>Break-even price per unit</span><span>{r.breakEvenPrice == null ? "—" : money(r.breakEvenPrice)}</span></div>
              <div className="trow">
                <span>Price for <input type="number" min="1" max="95" value={target} onChange={(e) => setTarget(e.target.value)} style={{ width: 58, padding: "2px 6px", fontSize: 13, display: "inline-block" }} aria-label="Target margin" />% margin</span>
                <strong>{r.recommendedPrice == null ? "—" : money(r.recommendedPrice)}</strong>
              </div>
              {r.recommendedPrice != null && <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setInp({ ...inp, unit_price: r.recommendedPrice })}>Use this price</button>}
              <div className="field-hint" style={{ marginTop: 10 }}>
                Gross profit ≠ net profit. Rent, utilities, software and non-order wages are overheads and come off afterwards.
                These are estimates — actual profit is recorded on the purchase order once costs are known.
              </div>
              <button className="btn btn-block" style={{ marginTop: 12 }} disabled={r.errors.length > 0} onClick={save}>Save this check{link || quoteLink || poLink ? " and link it" : ""}</button>
            </div>
            {r.volume.length > 0 && (
              <div className="card">
                <div className="card-title">Effect of volume discounts</div>
                <table className="dtable">
                  <thead><tr><th>From</th><th className="num">Disc.</th><th className="num">Revenue</th><th className="num">Gross profit</th><th className="num">Margin</th></tr></thead>
                  <tbody>{r.volume.map((v) => (
                    <tr key={v.min_qty}><td>{v.qty} units</td><td className="num">{v.discount_pct}%</td><td className="num">{money0(v.revenue)}</td>
                      <td className="num" style={{ color: v.grossProfit < 0 ? "var(--rust)" : undefined }}>{money0(v.grossProfit)}</td>
                      <td className="num" style={{ color: v.marginPct != null && v.marginPct < settings.warn ? "var(--rust)" : undefined }}>{v.marginPct == null ? "—" : `${v.marginPct.toFixed(1)}%`}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "saved" && (
        <div className="card" style={{ padding: 0 }}>
          <table className="dtable">
            <thead><tr><th>Check</th><th>Linked to</th><th className="num">Revenue</th><th className="num">Est. gross profit</th><th className="num">Margin</th><th>By</th><th></th></tr></thead>
            <tbody>{calcs.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.label || "Untitled"}</strong><div className="sub">{c.order_kind} · {fmtDate(c.created_at)}</div></td>
                <td>{c.opportunity_id ? <Link className="rowlink" href={`/crm/opportunities/${c.opportunity_id}`}>{c.opp_title}</Link>
                  : c.invoice_id ? <Link className="rowlink" href={`/invoices?open=${c.invoice_id}`}>{c.quote_number}</Link>
                  : c.po_id ? <Link className="rowlink" href={`/crm/po/${c.po_id}`}>PO {c.po_number || `#${c.po_id}`}</Link> : "—"}</td>
                <td className="num">{money(c.results?.revenue)}</td>
                <td className="num">{money(c.results?.grossProfit)}</td>
                <td className="num" style={{ color: Number(c.results?.marginPct) < settings.warn ? "var(--rust)" : undefined }}>{c.results?.marginPct == null ? "—" : `${Number(c.results.marginPct).toFixed(1)}%`}</td>
                <td>{c.by_name}</td>
                <td><button className="btn btn-ghost btn-sm" onClick={() => { setInp({ ...BLANK, ...c.inputs }); setTiers(c.inputs?.tiers || []); setLabel(c.label); setLink(c.opportunity_id ? String(c.opportunity_id) : ""); setTab("calc"); }}>Open</button></td>
              </tr>
            ))}</tbody>
          </table>
          {calcs.length === 0 && <div className="empty">No saved checks yet.</div>}
        </div>
      )}

      {tab === "agreements" && (
        <>
          {canEditPrices
            ? <button className="btn btn-sm" style={{ marginBottom: 12 }} onClick={() => setAg({ account_id: "", product: "", unit_price: "", min_qty: "", discount_pct: "", valid_from: "", valid_to: "", notes: "" })}>+ Agreed price</button>
            : <div className="muted" style={{ marginBottom: 12 }}>Only owners and managers can change agreed prices.</div>}
          <div className="card" style={{ padding: 0 }}>
            <table className="dtable">
              <thead><tr><th>Account</th><th>Product</th><th className="num">Unit price</th><th className="num">Min qty</th><th className="num">Disc.</th><th>Valid</th><th></th></tr></thead>
              <tbody>{agreements.map((g) => (
                <tr key={g.id}>
                  <td><Link className="rowlink" href={`/crm/accounts/${g.account_id}`}>{g.account_name}</Link>{g.contract_title && <div className="sub">{g.contract_title}</div>}</td>
                  <td>{g.product}{g.notes && <div className="sub">{g.notes}</div>}</td>
                  <td className="num">{money(g.unit_price)}</td>
                  <td className="num">{g.min_qty || "—"}</td>
                  <td className="num">{Number(g.discount_pct) ? `${Number(g.discount_pct)}%` : "—"}</td>
                  <td>{g.valid_from ? fmtDate(g.valid_from) : "now"} – {g.valid_to ? fmtDate(g.valid_to) : "ongoing"}</td>
                  <td>{canEditPrices && <button className="btn btn-ghost btn-sm" onClick={() => setAg({ ...g, valid_from: g.valid_from ? String(g.valid_from).slice(0, 10) : "", valid_to: g.valid_to ? String(g.valid_to).slice(0, 10) : "" })}>Edit</button>}</td>
                </tr>
              ))}</tbody>
            </table>
            {agreements.length === 0 && <div className="empty">No agreed prices yet. They pre-fill quotes for that account automatically.</div>}
          </div>
          {ag && (
            <div className="card" style={{ marginTop: 14 }}>
              <form className="stack" onSubmit={saveAgreement}>
                <div className="form-grid-2">
                  <Field label="Account"><select value={ag.account_id} disabled={!!ag.id} onChange={(e) => setAg({ ...ag, account_id: e.target.value })} required><Opt blank="Choose…" pairs={accounts.map((a) => [a.id, a.name])} /></select></Field>
                  <Field label="Product"><input list="pf-catalog2" value={ag.product} onChange={(e) => setAg({ ...ag, product: e.target.value })} required /><datalist id="pf-catalog2">{catalog.map((c) => <option key={c.name} value={c.name} />)}</datalist></Field>
                  <Field label="Unit price ($)"><input type="number" min="0" step="0.01" value={ag.unit_price} onChange={(e) => setAg({ ...ag, unit_price: e.target.value })} required /></Field>
                  <Field label="Minimum quantity"><input type="number" min="0" value={ag.min_qty ?? ""} onChange={(e) => setAg({ ...ag, min_qty: e.target.value })} /></Field>
                  <Field label="Volume discount (%)"><input type="number" min="0" max="100" value={ag.discount_pct ?? ""} onChange={(e) => setAg({ ...ag, discount_pct: e.target.value })} /></Field>
                  <Field label="Valid from"><input type="date" value={ag.valid_from} onChange={(e) => setAg({ ...ag, valid_from: e.target.value })} /></Field>
                  <Field label="Valid to"><input type="date" value={ag.valid_to} onChange={(e) => setAg({ ...ag, valid_to: e.target.value })} /></Field>
                  <Field label="Notes"><input value={ag.notes} onChange={(e) => setAg({ ...ag, notes: e.target.value })} /></Field>
                </div>
                <div className="quick-actions">
                  <button className="btn btn-sm">Save</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAg(null)}>Cancel</button>
                  {ag.id && <button type="button" className="btn btn-danger" onClick={async () => { await send("/api/crm/pricing", "DELETE", { id: ag.id }); setAg(null); router.refresh(); }}>Remove</button>}
                </div>
              </form>
            </div>
          )}
        </>
      )}
    </>
  );
}

function strip(p) {
  const { label, ...rest } = p;
  return Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v)]));
}
