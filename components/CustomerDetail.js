"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { MoreMenu } from "./crm/kit";
import { fmtDate, money, StatusPill } from "./ui";
import { Modal, toast, toastUndo, CountUp, Tilt } from "./client";

const TYPES = [
  ["retail", "Retail"], ["planner", "Event planner"], ["venue", "Venue"],
  ["corporate", "Corporate"], ["wholesale", "Wholesale"],
];

export default function CustomerDetail({ customer, orders, invoices, payments, activity, allCustomers, stats, isAdmin, gallery = [], canDelete = true }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [eraseName, setEraseName] = useState("");
  const [eraseError, setEraseError] = useState("");
  const [mergeFrom, setMergeFrom] = useState("");
  const [form, setForm] = useState({
    name: customer.name || "", phone: customer.phone || "", email: customer.email || "",
    type: customer.type || "retail", company: customer.company || "", notes: customer.notes || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function api(body, msg) {
    const res = await fetch("/api/customers", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, id: customer.id }),
    });
    if (res.ok) { router.refresh(); if (msg) toast(msg); }
    return res;
  }

  async function saveEdit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const res = await api({ ...form, edit: true }, "Customer updated");
    setSaving(false);
    if (res.ok) setEditing(false);
    else {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Could not save.");
    }
  }

  async function doMerge(e) {
    e.preventDefault();
    if (!mergeFrom) return;
    const res = await api({ merge_from: mergeFrom }, "Customers merged — all history moved here");
    if (res.ok) setMerging(false);
    else {
      const d = await res.json().catch(() => ({}));
      toast(d.error || "Merge failed", "err");
    }
  }

  async function removeCustomer() {
    const res = await fetch("/api/customers", {
      method: "DELETE", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: customer.id }),
    });
    if (res.ok) {
      toastUndo(`${customer.name} moved to trash`, async () => {
        await fetch("/api/customers", {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: customer.id, restore: true }),
        });
        toast("Customer restored");
        router.refresh();
      });
      router.push("/customers");
      router.refresh();
    } else {
      const d = await res.json().catch(() => ({}));
      toast(d.error || "Couldn't delete this customer.", "err");
    }
  }

  return (
    <>
      <div className="crumbs">
        <Link href="/customers">Customers</Link>
        <span>›</span>
        <span>{customer.name}</span>
      </div>

      <div className="detail-head">
        <div>
          <div className="detail-title">
            <span className="monogram lg" aria-hidden="true">{(customer.name || "?").trim().charAt(0).toUpperCase()}</span>
            {customer.name}
            <span className="pill pill-gray" style={{ textTransform: "capitalize" }}>{customer.type}</span>
          </div>
          <div className="detail-sub">
            {customer.company && <><strong style={{ fontWeight: 600, color: "var(--ink)" }}>{customer.company}</strong>{"  ·  "}</>}
            {[customer.phone, customer.email].filter(Boolean).join("  ·  ") || "No contact details yet"}
            {stats.firstOrder ? `  ·  customer since ${fmtDate(stats.firstOrder)}` : ""}
          </div>
        </div>
        <div className="detail-actions">
          <Link href={`/orders?new=1&customer=${customer.id}`} className="btn btn-sm">New order</Link>
          <Link href={`/invoices?new=1&customer=${customer.id}`} className="btn btn-ghost btn-sm">New invoice</Link>
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit</button>
          <MoreMenu label="More for this customer" items={[
            isAdmin && { label: "Merge a duplicate into this customer", onClick: () => setMerging(true) },
            isAdmin && { label: "Download their information", href: `/api/privacy/customers/${customer.id}`, download: true },
            isAdmin && !customer.erased_at && { label: "Erase personal details…", danger: true, onClick: () => setErasing(true) },
            canDelete && { label: "Delete customer", danger: true, onClick: removeCustomer },
          ]} />
        </div>
      </div>

      {customer.erased_at && (
        <div className="notice" role="note" style={{ marginBottom: 16 }}>
          Personal details erased on {fmtDate(customer.erased_at)} at the customer's request. Their sales stay for tax records.
        </div>
      )}

      <div className="grid grid-4 stagger" style={{ marginBottom: 16 }}>
        <Tilt className="card stat">
          <div className="stat-value"><CountUp value={stats.lifetime} money /></div>
          <div className="stat-label">Lifetime value (completed orders)</div>
        </Tilt>
        <Tilt className="card stat">
          <div className="stat-value"><CountUp value={stats.orderCount} /></div>
          <div className="stat-label">Orders ({stats.openCount} open)</div>
        </Tilt>
        <Tilt className="card stat">
          <div className="stat-value"><CountUp value={stats.avgOrder} money /></div>
          <div className="stat-label">Average order</div>
        </Tilt>
        <Tilt className="card stat">
          <div className="stat-value"><CountUp value={stats.totalPaid} money /></div>
          <div className="stat-label">Total collected</div>
        </Tilt>
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <div className="card-title">Orders</div>
            {orders.length === 0 && <div className="empty" style={{ padding: "10px 0" }}>No orders yet — start one with “+ New order”.</div>}
            {orders.map((o) => (
              <Link href={`/orders/${o.id}`} className="row row-link" key={o.id} style={{ display: "flex" }}>
                <div className="row-main">
                  <div className="row-title">#{o.id} · {fmtDate(o.delivery_date)}{Number(o.total) > 0 ? ` · ${money(o.total)}` : ""}</div>
                  <div className="row-sub">
                    {(o.fulfillment_type || "delivery") === "pickup" ? "Pickup" : "Delivery"}
                    {o.items_desc ? ` · ${o.items_desc.slice(0, 70)}${o.items_desc.length > 70 ? "…" : ""}` : ""}
                  </div>
                </div>
                <div className="row-side">
                  {o.payment_status === "paid" && <span className="pill pill-green">Paid</span>}
                  {o.payment_status === "deposit" && <span className="pill pill-amber">Deposit</span>}
                  <StatusPill status={o.status} />
                </div>
              </Link>
            ))}
          </div>

          {gallery.length > 0 && (
            <div className="card">
              <div className="card-title">
                What we've made for them
                <span className="spacer" />
                <span className="muted" style={{ fontSize: 12.5, fontWeight: 500 }}>Open one to see the order behind it</span>
              </div>
              <div className="past-work">
                {gallery.map((g) => (
                  <Link key={g.id} href={`/orders/${g.order_id}`} className="past-work-item" title={g.caption || `Order #${g.order_id}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/media/${g.id}?v=thumb`} alt={g.caption || `Order #${g.order_id}`} loading="lazy" />
                    <span>{fmtDate(g.delivery_date)}{g.occasion ? ` · ${g.occasion}` : ""}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-title">Payments</div>
            {payments.length === 0 && <div className="empty" style={{ padding: "10px 0" }}>No payments recorded.</div>}
            {payments.slice(0, 12).map((p) => (
              <div className="row" key={p.id}>
                <div className="row-main">
                  <div className="row-title">{money(p.amount)}</div>
                  <div className="row-sub">
                    {fmtDate(p.paid_date)} · {p.method}
                    {p.order_id ? ` · order #${p.order_id}` : ""}
                    {p.invoice_number ? ` · ${p.invoice_number}` : ""}
                  </div>
                </div>
                {p.order_id && (
                  <div className="row-side">
                    <Link href={`/orders/${p.order_id}`} className="btn btn-ghost btn-sm">View order</Link>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <div className="card-title">Invoices & quotes</div>
            {invoices.length === 0 && <div className="empty" style={{ padding: "10px 0" }}>No documents yet.</div>}
            {invoices.map((inv) => (
              <div className="row" key={inv.id}>
                <div className="row-main">
                  <div className="row-title">{inv.number}</div>
                  <div className="row-sub">{inv.kind === "quote" ? "Quotation" : "Invoice"} · {money(inv.computed_total)} · {inv.status}</div>
                </div>
                <div className="row-side">
                  <a className="btn btn-ghost btn-sm" href={`/i/${inv.token}`} target="_blank" rel="noreferrer">View</a>
                  <Link className="btn btn-ghost btn-sm" href={`/invoices?open=${inv.id}`}>Edit</Link>
                </div>
              </div>
            ))}
          </div>

          <div className="card">
            <div className="card-title">
              Notes
              <span className="spacer" />
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit</button>
            </div>
            {customer.notes
              ? <div style={{ fontSize: 13.5, whiteSpace: "pre-wrap" }}>{customer.notes}</div>
              : <div className="empty" style={{ padding: "10px 0" }}>Preferences, allergies, referral source, key dates…</div>}
          </div>

          {activity.length > 0 && (
            <div className="card">
              <div className="card-title">History</div>
              <div className="timeline">
                {activity.map((a) => (
                  <div className="tl-item" key={a.id}>
                    <div className="tl-text"><strong>{a.user_name || "System"}</strong> {a.summary}</div>
                    <div className="tl-time">{fmtDate(a.created_at)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {editing && (
        <Modal title={`Edit — ${customer.name}`} onClose={() => setEditing(false)}>
          <form className="stack" onSubmit={saveEdit}>
            <div className="form-grid-2">
              <label className="field">
                <span>Name</span>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              </label>
              <label className="field">
                <span>Type</span>
                <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            </div>
            <div className="form-grid-2">
              <label className="field">
                <span>Phone</span>
                <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </label>
              <label className="field">
                <span>Email</span>
                <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </label>
            </div>
            <label className="field">
              <span>Company or venue</span>
              <input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
            </label>
            <label className="field">
              <span>Notes</span>
              <textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </label>
            {error && <div className="error-text">{error}</div>}
            <button className="btn" type="submit" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
          </form>
        </Modal>
      )}

      {erasing && (
        <Modal title={`Erase ${customer.name}'s personal details?`} onClose={() => { setErasing(false); setEraseName(""); setEraseError(""); }}>
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault();
            setEraseError("");
            const res = await fetch(`/api/privacy/customers/${customer.id}`, {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "erase", confirm: eraseName }),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) { setEraseError(d.error || "That didn't work."); return; }
            toast("Personal details erased");
            setErasing(false);
            router.refresh();
          }}>
            <p>
              For a customer who asks the studio to delete their information. Their name, phone, email, address, notes,
              conversation notes and order photos are removed for good, and they won't be contacted again.
            </p>
            <p className="muted">
              Their orders, invoices and payments stay, with amounts and dates but no name, because business records have to
              be kept for six years for tax. Download their information first if they also asked for a copy.
            </p>
            <label className="field">
              <span>Type <strong>{customer.name}</strong> to confirm</span>
              <input value={eraseName} onChange={(e) => setEraseName(e.target.value)} autoComplete="off" autoFocus />
            </label>
            {eraseError && <div className="error-text" role="alert">{eraseError}</div>}
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setErasing(false)}>Keep their details</button>
              <button className="btn btn-bad" disabled={eraseName.trim().toLowerCase() !== customer.name.trim().toLowerCase()}>Erase for good</button>
            </div>
          </form>
        </Modal>
      )}
      {merging && (
        <Modal title="Merge a duplicate into this customer" onClose={() => setMerging(false)}>
          <form className="stack" onSubmit={doMerge}>
            <p className="muted">
              Pick the duplicate record. All of its orders, invoices and payments move to{" "}
              <strong>{customer.name}</strong>, and the duplicate goes to the trash. This fixes
              double-entries without losing any history.
            </p>
            <label className="field">
              <span>Duplicate customer</span>
              <select value={mergeFrom} onChange={(e) => setMergeFrom(e.target.value)} required>
                <option value="">Choose…</option>
                {allCustomers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <button className="btn" type="submit" disabled={!mergeFrom}>Merge into {customer.name}</button>
          </form>
        </Modal>
      )}
    </>
  );
}
