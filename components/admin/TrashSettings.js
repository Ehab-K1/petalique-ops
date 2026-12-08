"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { timeAgo, stamp } from "@/lib/when";

const AREA = {
  order: "Order", customer: "Customer", invoice: "Invoice or quote", payment: "Payment", expense: "Expense",
  deal: "Deal", business: "Business", lead: "Lead or contact",
};

/* Everything deleted anywhere lands here. Restore puts it back with its links intact. */
export default function TrashSettings() {
  const router = useRouter();
  const [items, setItems] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [area, setArea] = useState("all");

  async function load() {
    const res = await fetch("/api/trash");
    if (res.ok) setItems((await res.json()).items);
    else setItems([]);
  }
  useEffect(() => { load(); }, []);

  async function act(item, action) {
    const res = await fetch("/api/trash", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entity: item.entity, id: item.id, action }),
    });
    setConfirm(null);
    if (res.ok) {
      toast(action === "restore" ? `${item.title} is back where it was` : `${item.title} is deleted for good`);
      load();
      router.refresh();
    } else {
      const d = await res.json().catch(() => ({}));
      toast(d.error || "That didn't work. Try again.", "err");
    }
  }

  const areas = items ? [...new Set(items.map((i) => i.entity))] : [];
  const shown = items ? items.filter((i) => area === "all" || i.entity === area) : [];

  return (
    <section className="card admin-card">
      <div className="card-title">
        Trash
        {items && <small>{items.length} item{items.length === 1 ? "" : "s"}</small>}
        <span className="spacer" />
        {areas.length > 1 && (
          <select className="inline-select" value={area} onChange={(e) => setArea(e.target.value)} aria-label="Show">
            <option value="all">Everything</option>
            {areas.map((a) => <option key={a} value={a}>{AREA[a] || a}</option>)}
          </select>
        )}
      </div>
      <p className="muted settings-lede">
        Deleted orders, customers, invoices, payments, expenses and sales records wait here. Restoring puts one back
        exactly where it was, links and history included.
      </p>
      {items === null && <div className="empty">Loading the trash…</div>}
      {items && items.length === 0 && <div className="empty">The trash is empty.</div>}
      {shown.length > 0 && (
        <div className="table-wrap">
          <table className="dtable">
            <thead>
              <tr><th>Item</th><th>Type</th><th>Deleted</th><th className="num"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              {shown.map((it) => (
                <tr key={`${it.entity}-${it.id}`}>
                  <td>
                    <strong>{it.title}</strong>
                    {it.sub && <div className="sub">{it.sub}</div>}
                  </td>
                  <td>{AREA[it.entity] || it.entity}</td>
                  <td>
                    <span title={stamp(it.deleted_at)}>{timeAgo(it.deleted_at)}</span>
                    {it.deleted_by && <div className="sub">by {it.deleted_by}</div>}
                  </td>
                  <td className="num">
                    <span className="row-actions">
                      {confirm === `${it.entity}-${it.id}` ? (
                        <>
                          <span className="error-text">Gone for good?</span>
                          <button className="btn btn-bad btn-sm" onClick={() => act(it, "purge")}>Delete</button>
                          <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(null)}>Keep</button>
                        </>
                      ) : (
                        <>
                          <button className="btn btn-ghost btn-sm" onClick={() => act(it, "restore")}>Restore</button>
                          <button className="btn-danger btn" onClick={() => setConfirm(`${it.entity}-${it.id}`)}>Delete forever</button>
                        </>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
