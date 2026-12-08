"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";
import { send, Opt, Field, money0, localToday } from "./kit";
import POForm from "./POForm";
import { CONTRACT_STATUSES, PO_STATUSES } from "@/lib/crm-constants";
import { fmtDate, money } from "../ui";

const CSTATUS = Object.fromEntries(CONTRACT_STATUSES);
const PSTATUS = Object.fromEntries(PO_STATUSES);
const BILLING = ["Per delivery", "Weekly", "Bi-weekly", "Monthly", "Quarterly", "Annually"];
const TERMS = ["Due on receipt", "Net 7", "Net 15", "Net 30", "50% deposit, balance on delivery"];

function blankContract(accountId) {
  return {
    account_id: accountId || "", opportunity_id: "", title: "", status: "draft", start_date: "", end_date: "", renewal_date: "",
    est_monthly_value: "", min_order_qty: "", product_requirements: "", agreed_prices: [{ product: "", unit_price: "", min_qty: "" }],
    volume_discounts: "", delivery_schedule: "", billing_frequency: "Monthly", payment_terms: "Net 15",
    deposit_requirements: "", document_links: "", manager_id: "", notes: "",
  };
}

export default function Contracts({ contracts, pos, accounts, opps, users, agreements, taxRate, canEdit }) {
  const router = useRouter();
  const today = localToday();
  const [tab, setTab] = useState("contracts");
  const [account, setAccount] = useState("");
  const [status, setStatus] = useState("");
  const [cForm, setCForm] = useState(null);
  const [poForm, setPoForm] = useState(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("account")) setAccount(p.get("account"));
    if (p.get("tab") === "pos") setTab("pos");
    if (p.get("status")) setStatus(p.get("status"));
    const open = p.get("open");
    if (open) { const c = contracts.find((x) => String(x.id) === open); if (c) setCForm(toForm(c)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cList = useMemo(() => contracts.filter((c) => (!account || String(c.account_id) === account) && (tab !== "contracts" || !status || c.status === status)), [contracts, account, status, tab]);
  const pList = useMemo(() => pos.filter((p) => (!account || String(p.account_id) === account) && (tab !== "pos" || !status || p.status === status)), [pos, account, status, tab]);

  const active = contracts.filter((c) => ["active", "renewal_due"].includes(c.status));
  const monthly = active.reduce((s, c) => s + Number(c.est_monthly_value || 0), 0);
  const due = contracts.filter((c) => c.status === "renewal_due").length;
  const review = pos.filter((p) => p.status === "review").length;
  const upcoming = pos.filter((p) => ["approved", "in_production"].includes(p.status) && p.fulfilment_date && String(p.fulfilment_date).slice(0, 10) >= today).length;

  function toForm(c) {
    const d = (x) => (x ? String(x).slice(0, 10) : "");
    return { ...c, start_date: d(c.start_date), end_date: d(c.end_date), renewal_date: d(c.renewal_date),
      agreed_prices: (c.agreed_prices || []).length ? c.agreed_prices : [{ product: "", unit_price: "", min_qty: "" }] };
  }

  async function saveContract(e) {
    e.preventDefault();
    const body = { ...cForm, agreed_prices: cForm.agreed_prices.filter((p) => p.product) };
    const r = cForm.id ? await send("/api/crm/contracts", "PATCH", { ...body, edit: true }) : await send("/api/crm/contracts", "POST", body);
    if (r.ok) { toast("Contract saved — agreed prices now pre-fill this account's quotes and POs"); setCForm(null); router.refresh(); }
  }
  async function renew(c) {
    if (!window.confirm(`Renew “${c.title}” for another term with the same length and prices?`)) return;
    const r = await send("/api/crm/contracts", "PATCH", { id: c.id, renew: true });
    if (r.ok) { toast("Renewed"); router.refresh(); }
  }

  return (
    <>
      <div className="kpis">
        <div className="card kpi"><div className="kpi-label">Active contract revenue</div><div className="kpi-value">{money0(monthly)}<span className="muted" style={{ fontSize: 13 }}>/mo</span></div><div className="kpi-sub">{active.length} active · {money0(monthly * 12)}/yr run-rate</div></div>
        <div className="card kpi"><div className="kpi-label">Renewals due (45 days)</div><div className="kpi-value" style={due ? { color: "var(--amber)" } : undefined}>{due}</div></div>
        <div className="card kpi"><div className="kpi-label">POs to review</div><div className="kpi-value" style={review ? { color: "var(--amber)" } : undefined}>{review}</div></div>
        <div className="card kpi"><div className="kpi-label">Upcoming PO deliveries</div><div className="kpi-value">{upcoming}</div></div>
      </div>

      <div className="tabs">
        <button className={"tab" + (tab === "contracts" ? " on" : "")} onClick={() => { setTab("contracts"); setStatus(""); }}>Contracts ({contracts.length})</button>
        <button className={"tab" + (tab === "pos" ? " on" : "")} onClick={() => { setTab("pos"); setStatus(""); }}>Purchase orders ({pos.length})</button>
      </div>
      <div className="filters">
        <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account"><option value="">All accounts</option><Opt pairs={accounts.map((a) => [String(a.id), a.name])} /></select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Any status</option><Opt pairs={tab === "contracts" ? CONTRACT_STATUSES : PO_STATUSES} /></select>
        {tab === "contracts" && canEdit && <button className="btn btn-sm" onClick={() => setCForm(blankContract(account))}>+ New contract</button>}
        {tab === "pos" && <button className="btn btn-sm" onClick={() => setPoForm("new")}>+ Log PO</button>}
      </div>

      {tab === "contracts" && (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="dtable">
              <thead><tr><th>Contract</th><th>Term</th><th>Renewal</th><th className="num">Monthly</th><th>Billing</th><th>Status</th><th>Manager</th><th></th></tr></thead>
              <tbody>{cList.map((c) => (
                <tr key={c.id}>
                  <td><strong>{c.title}</strong><div className="sub"><Link className="link-green" href={`/crm/accounts/${c.account_id}`}>{c.account_name}</Link> · {c.po_count} PO{c.po_count === 1 ? "" : "s"}</div></td>
                  <td>{c.start_date ? fmtDate(c.start_date) : "—"} – {c.end_date ? fmtDate(c.end_date) : "open"}</td>
                  <td style={c.status === "renewal_due" ? { color: "var(--amber)", fontWeight: 600 } : undefined}>{c.renewal_date ? fmtDate(c.renewal_date) : "—"}</td>
                  <td className="num">{c.est_monthly_value ? money0(c.est_monthly_value) : "—"}</td>
                  <td>{c.billing_frequency || "—"}<div className="sub">{c.payment_terms}</div></td>
                  <td><span className={"pill " + (c.status === "active" ? "pill-green" : c.status === "renewal_due" ? "pill-amber" : c.status === "expired" ? "pill-rust" : "pill-gray")}>{CSTATUS[c.status]}</span></td>
                  <td>{c.manager_name || "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => setCForm(toForm(c))}>{canEdit ? "Edit" : "View"}</button>
                    {canEdit && ["active", "renewal_due", "expired"].includes(c.status) && <button className="btn btn-ghost btn-sm" style={{ marginLeft: 6 }} onClick={() => renew(c)}>Renew</button>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
            {cList.length === 0 && <div className="empty">No contracts yet. When a venue or office agrees to standing flowers, record the terms here — prices then pre-fill every quote and PO.</div>}
          </div>
        </div>
      )}

      {tab === "pos" && (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="dtable">
              <thead><tr><th>PO</th><th>Fulfilment</th><th className="num">Total</th><th className="num">Est. GP</th><th className="num">Actual GP</th><th>Status</th><th>Payment</th><th>Order / invoice</th></tr></thead>
              <tbody>{pList.map((p) => (
                <tr key={p.id}>
                  <td><Link className="rowlink" href={`/crm/po/${p.id}`}>PO {p.po_number || `#${p.id}`}</Link>
                    <div className="sub">{p.account_name}{p.recurrence ? ` · repeats ${p.recurrence}` : ""}{p.parent_id ? " · recurring" : ""}</div></td>
                  <td>{p.fulfilment_date ? fmtDate(p.fulfilment_date) : "—"}</td>
                  <td className="num">{money(p.totals.total)}</td>
                  <td className="num">{money0(p.totals.estGrossProfit)}</td>
                  <td className="num">{p.totals.actualGrossProfit == null ? "—" : money0(p.totals.actualGrossProfit)}</td>
                  <td><span className={"pill " + (p.status === "review" ? "pill-amber" : p.status === "fulfilled" ? "pill-green" : p.status === "cancelled" ? "pill-gray" : "pill-gold")}>{PSTATUS[p.status]}</span></td>
                  <td>{p.order_id ? <span className={"pill " + (p.payment_status === "paid" ? "pill-green" : p.payment_status === "deposit" ? "pill-amber" : "pill-gray")}>{p.payment_status}</span> : "—"}</td>
                  <td>{p.order_id ? <Link className="link-green" href={`/orders/${p.order_id}`}>#{p.order_id}</Link> : "—"}{p.invoice_number ? <div className="sub">{p.invoice_number}</div> : null}</td>
                </tr>
              ))}</tbody>
            </table>
            {pList.length === 0 && <div className="empty">No purchase orders yet.</div>}
          </div>
        </div>
      )}

      {cForm && (
        <Modal title={cForm.id ? cForm.title : "New contract"} onClose={() => setCForm(null)}>
          <form className="stack" onSubmit={saveContract}>
            <fieldset disabled={!canEdit} style={{ border: "none", display: "contents" }}>
              <div className="form-grid-2">
                <Field label="Business account"><select value={cForm.account_id} disabled={!!cForm.id} onChange={(e) => setCForm({ ...cForm, account_id: e.target.value })} required><Opt blank="Choose…" pairs={accounts.map((a) => [a.id, a.name])} /></select></Field>
                <Field label="Contract title"><input value={cForm.title} onChange={(e) => setCForm({ ...cForm, title: e.target.value })} required placeholder="Weekly lobby & reception florals" /></Field>
                <Field label="Status"><select value={cForm.status} onChange={(e) => setCForm({ ...cForm, status: e.target.value })}><Opt pairs={CONTRACT_STATUSES} /></select></Field>
                <Field label="Account manager"><select value={cForm.manager_id || ""} onChange={(e) => setCForm({ ...cForm, manager_id: e.target.value })}><Opt blank="Me" pairs={users.map((u) => [u.id, u.name])} /></select></Field>
                <Field label="Start date"><input type="date" value={cForm.start_date} onChange={(e) => setCForm({ ...cForm, start_date: e.target.value })} /></Field>
                <Field label="End date"><input type="date" value={cForm.end_date} onChange={(e) => setCForm({ ...cForm, end_date: e.target.value })} /></Field>
                <Field label="Renewal date" hint="A renewal task is created 30 days before"><input type="date" value={cForm.renewal_date} onChange={(e) => setCForm({ ...cForm, renewal_date: e.target.value })} /></Field>
                <Field label="Est. monthly value ($)"><input type="number" min="0" value={cForm.est_monthly_value ?? ""} onChange={(e) => setCForm({ ...cForm, est_monthly_value: e.target.value })} /></Field>
                <Field label="Minimum order quantities"><input value={cForm.min_order_qty} onChange={(e) => setCForm({ ...cForm, min_order_qty: e.target.value })} placeholder="e.g. 6 arrangements per delivery" /></Field>
                <Field label="Delivery schedule"><input value={cForm.delivery_schedule} onChange={(e) => setCForm({ ...cForm, delivery_schedule: e.target.value })} placeholder="Mondays before 9am, loading dock" /></Field>
                <Field label="Billing frequency"><select value={cForm.billing_frequency} onChange={(e) => setCForm({ ...cForm, billing_frequency: e.target.value })}><Opt pairs={BILLING} /></select></Field>
                <Field label="Payment terms"><input list="pf-terms" value={cForm.payment_terms} onChange={(e) => setCForm({ ...cForm, payment_terms: e.target.value })} /><datalist id="pf-terms">{TERMS.map((t) => <option key={t} value={t} />)}</datalist></Field>
                <Field label="Deposit requirements"><input value={cForm.deposit_requirements} onChange={(e) => setCForm({ ...cForm, deposit_requirements: e.target.value })} /></Field>
                <Field label="Volume discounts"><input value={cForm.volume_discounts} onChange={(e) => setCForm({ ...cForm, volume_discounts: e.target.value })} placeholder="5% over 20 pieces, 10% over 50" /></Field>
              </div>
              <Field label="Product requirements"><textarea rows={2} value={cForm.product_requirements} onChange={(e) => setCForm({ ...cForm, product_requirements: e.target.value })} placeholder="Colour palette, vessel style, allergen-free, no lilies in dining areas…" /></Field>
              <div className="form-section">Agreed unit prices</div>
              {cForm.agreed_prices.map((p, i) => (
                <div className="form-grid-2" key={i} style={{ gridTemplateColumns: "2fr 1fr 1fr" }}>
                  <Field label="Product"><input value={p.product} onChange={(e) => { const x = [...cForm.agreed_prices]; x[i] = { ...p, product: e.target.value }; setCForm({ ...cForm, agreed_prices: x }); }} /></Field>
                  <Field label="Unit price ($)"><input type="number" min="0" step="0.01" value={p.unit_price} onChange={(e) => { const x = [...cForm.agreed_prices]; x[i] = { ...p, unit_price: e.target.value }; setCForm({ ...cForm, agreed_prices: x }); }} /></Field>
                  <Field label="Min qty"><input type="number" min="0" value={p.min_qty ?? ""} onChange={(e) => { const x = [...cForm.agreed_prices]; x[i] = { ...p, min_qty: e.target.value }; setCForm({ ...cForm, agreed_prices: x }); }} /></Field>
                </div>
              ))}
              {canEdit && <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setCForm({ ...cForm, agreed_prices: [...cForm.agreed_prices, { product: "", unit_price: "", min_qty: "" }] })}>+ Price</button>}
              <Field label="Contract documents (links — Google Drive, Dropbox, DocuSign)"><textarea rows={2} value={cForm.document_links} onChange={(e) => setCForm({ ...cForm, document_links: e.target.value })} placeholder="One link per line" /></Field>
              {cForm.document_links && <div className="muted">{cForm.document_links.split(/\s+/).filter((l) => /^https?:/.test(l)).map((l) => <div key={l}><a className="link-green" href={l} target="_blank" rel="noreferrer">{l.slice(0, 70)}</a></div>)}</div>}
              <Field label="Notes"><textarea rows={2} value={cForm.notes} onChange={(e) => setCForm({ ...cForm, notes: e.target.value })} /></Field>
            </fieldset>
            {canEdit ? <button className="btn">Save contract</button> : <div className="muted">Only owners and managers can change contracts.</div>}
          </form>
        </Modal>
      )}
      {poForm && <POForm accounts={accounts} contracts={contracts} opps={opps} agreements={agreements} taxRate={taxRate}
        presetAccount={account} onClose={(d) => { setPoForm(null); if (d?.id) router.push(`/crm/po/${d.id}`); }} />}
    </>
  );
}
