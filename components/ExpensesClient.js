"use client";

import { IconPlus, IconCamera } from "./icons";
import { MoreMenu } from "./crm/kit";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { fmtDate, money, Leaderboard, localDateISO } from "./ui";
import { Modal, toast, toastUndo, CountUp, Tilt } from "./client";
import Photos, { uploadPending, prepareImage, PhotoThumb } from "./Photos";

export const CATEGORIES = [
  ["flowers", "Flowers & stems"],
  ["materials", "Materials & supplies"],
  ["services", "Services & subscriptions"],
  ["legal", "Legal & professional"],
  ["payroll", "Payroll & people"],
  ["delivery", "Delivery & fuel"],
  ["marketing", "Marketing & ads"],
  ["rent", "Rent & utilities"],
  ["other", "Other"],
];

const catLabel = (c) => (CATEGORIES.find(([v]) => v === c) || [])[1] || c;

const METHODS = ["", "Cash", "Card", "E-transfer", "PayPal", "Bank transfer", "Other"];

const BLANK = {
  category: "flowers", description: "", vendor: "", amount: "",
  expense_date: localDateISO(),
  method: "", recurring: false, notes: "", tax_amount: "",
};
const HST = 13;
const hstFrom = (amount) => {
  const a = Number(amount);
  return a > 0 ? (a * HST / (100 + HST)).toFixed(2) : "";
};

export default function ExpensesClient({ expenses, thisMonth, lastMonth, thisYear, byCategory, revenueThisMonth, receipts = {}, canDelete = true }) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [pendingReceipts, setPendingReceipts] = useState([]);
  const [receiptFilter, setReceiptFilter] = useState("all");
  const snapRef = useRef(null);
  const [snapping, setSnapping] = useState(false);

  // "Snap a receipt": photo first, details second — the way it happens at the till
  async function onSnap(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    setSnapping(true);
    try {
      const added = [];
      for (const f of files.slice(0, 6)) {
        const prepared = await prepareImage(f, { max: 2000, quality: 0.84 });
        added.push({ key: Math.random().toString(36).slice(2), kind: "receipt", prepared, caption: "" });
      }
      setEditing(null);
      setForm({ ...BLANK, expense_date: localDateISO() });
      setPendingReceipts(added);
      setShowForm(true);
      setTimeout(() => document.getElementById("expense-amount")?.focus(), 80);
    } catch (err) {
      toast(err.message || "Couldn't read that photo", "err");
    } finally {
      setSnapping(false);
    }
  }

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("new")) setShowForm(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function removeExpense(x) {
    api("DELETE", { id: x.id }).then((res) => {
      if (res.ok) {
        toastUndo(`Expense moved to trash`, async () => {
          await api("PATCH", { id: x.id, restore: true }, "Expense restored");
        });
      }
    });
  }
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  const [catFilter, setCatFilter] = useState("all");

  async function api(method, body, msg) {
    const res = await fetch("/api/expenses", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      router.refresh();
      if (msg) toast(msg);
    }
    return res;
  }

  async function submit(e) {
    e.preventDefault();
    setError("");
    setSaving(true);
    const isEdit = Boolean(editing);
    const res = await api(
      isEdit ? "PATCH" : "POST",
      isEdit ? { ...form, id: editing.id } : form,
      isEdit ? "Expense updated" : pendingReceipts.length ? "Expense logged with its receipt" : "Expense logged"
    );
    if (res.ok && !isEdit && pendingReceipts.length) {
      const d = await res.clone().json().catch(() => ({}));
      if (d.id) {
        await uploadPending("expense", d.id, pendingReceipts);
        router.refresh();
      }
    }
    setSaving(false);
    if (res.ok) {
      setShowForm(false);
      setEditing(null);
      setPendingReceipts([]);
      setForm(BLANK);
    } else {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Could not save.");
    }
  }

  function startEdit(x) {
    setForm({
      category: x.category || "other",
      description: x.description || "",
      vendor: x.vendor || "",
      amount: x.amount ?? "",
      expense_date: String(x.expense_date).slice(0, 10),
      method: x.method || "",
      recurring: Boolean(x.recurring),
      notes: x.notes || "",
      tax_amount: x.tax_amount ?? "",
    });
    setEditing(x);
    setError("");
  }

  const filtered = useMemo(() => {
    let list = expenses;
    if (catFilter !== "all") list = list.filter((x) => x.category === catFilter);
    if (receiptFilter === "missing") list = list.filter((x) => !receipts[x.id]);
    if (q.trim()) {
      const s = q.trim().toLowerCase();
      list = list.filter((x) =>
        [x.description, x.vendor, x.notes, catLabel(x.category)]
          .filter(Boolean).some((v) => String(v).toLowerCase().includes(s))
      );
    }
    return list;
  }, [expenses, q, catFilter, receiptFilter, receipts]);
  const yearStart = `${localDateISO().slice(0, 4)}-01-01`;
  const missingThisYear = expenses.filter((x) => String(x.expense_date).slice(0, 10) >= yearStart && !receipts[x.id]).length;

  const profit = Number(revenueThisMonth.s) - Number(thisMonth.s);
  const margin = Number(revenueThisMonth.s) > 0 ? (profit / Number(revenueThisMonth.s)) * 100 : null;

  const formBody = (
    <form className="stack" onSubmit={submit}>
      <div className="form-grid-2">
        <label className="field">
          <span>Category</span>
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Total paid, including tax</span>
          <input id="expense-amount" type="number" step="0.01" min="0.01" value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })} required placeholder="45.00" />
        </label>
      </div>
      <label className="field">
        <span>What was it for?</span>
        <input value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="e.g. 200 rose stems, ribbon rolls, monthly bookkeeping" required />
      </label>
      <div className="form-grid-2">
        <label className="field">
          <span>Paid to (vendor), optional</span>
          <input value={form.vendor}
            onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="Impacts Florals" />
        </label>
        <label className="field">
          <span>Date</span>
          <input type="date" value={form.expense_date}
            onChange={(e) => setForm({ ...form, expense_date: e.target.value })} required />
        </label>
      </div>
      <div className="form-grid-2">
        <label className="field">
          <span>Payment method, optional</span>
          <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
            {METHODS.map((m) => <option key={m} value={m}>{m || "—"}</option>)}
          </select>
        </label>
        <label className="field">
          <span>HST in that total, optional</span>
          <div className="input-with-action">
            <input type="number" step="0.01" min="0" value={form.tax_amount}
              onChange={(e) => setForm({ ...form, tax_amount: e.target.value })} placeholder="0.00" />
            <button type="button" className="btn btn-ghost btn-sm" disabled={!Number(form.amount)}
              onClick={() => setForm({ ...form, tax_amount: hstFrom(form.amount) })}
              title="Work out 13% HST from a tax-included total">13%</button>
          </div>
        </label>
      </div>
      <label className="field">
        <span>Notes, optional</span>
        <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </label>
      <div>
        <span className="field-label">Receipt</span>
        <Photos
          key={editing ? `exp-${editing.id}` : "exp-new"}
          entity="expense"
          entityId={editing ? editing.id : null}
          kinds={[["receipt", "Receipt"]]}
          pending={pendingReceipts}
          onPending={setPendingReceipts}
          compact
          onChange={() => router.refresh()}
          emptyHint="Keep the receipt with the expense — the CRA asks for it if you claim the HST back."
        />
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, cursor: "pointer" }}>
        <input type="checkbox" checked={form.recurring} style={{ width: "auto" }}
          onChange={(e) => setForm({ ...form, recurring: e.target.checked })} />
        Recurring expense (rent, subscription, retainer…)
      </label>
      {error && <div className="error-text">{error}</div>}
      <button className="btn" type="submit" disabled={saving}>
        {saving ? "Saving..." : editing ? "Save changes" : "Log expense"}
      </button>
    </form>
  );

  return (
    <>
      <div className="grid grid-4 stagger" style={{ marginBottom: 16 }}>
        <Tilt className="card stat">
          <div className="stat-value"><CountUp value={thisMonth.s} money /></div>
          <div className="stat-label">Spent this month ({thisMonth.c} expenses)</div>
        </Tilt>
        <Tilt className="card stat">
          <div className="stat-value"><CountUp value={lastMonth.s} money /></div>
          <div className="stat-label">Last month</div>
        </Tilt>
        <Tilt className="card stat">
          <div className="stat-value"><CountUp value={thisYear.s} money /></div>
          <div className="stat-label">This year</div>
        </Tilt>
        <Tilt className="card stat">
          <div className="stat-value" style={{ color: profit >= 0 ? "var(--green-bright)" : "var(--rust)" }}>
            <CountUp value={profit} money />
          </div>
          <div className="stat-label">
            Profit this month{margin != null ? ` · ${margin.toFixed(0)}% margin` : ""}
          </div>
        </Tilt>
      </div>

      {missingThisYear > 0 && receiptFilter !== "missing" && (
        <div className="notice-line">
          <IconCamera size={15} />
          <span>{missingThisYear} expense{missingThisYear === 1 ? "" : "s"} this year {missingThisYear === 1 ? "has" : "have"} no receipt photo.</span>
          <button type="button" className="link-btn" onClick={() => setReceiptFilter("missing")}>Show {missingThisYear === 1 ? "it" : "them"}</button>
        </div>
      )}
      {byCategory.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-title">Where the money went this month</div>
          <Leaderboard rows={byCategory.map((c) => ({ label: catLabel(c.category), value: Number(c.s) }))} />
        </div>
      )}

      <div className="toolbar">
        <div className="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" />
          </svg>
          <input placeholder="Search expenses…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="inline-select" value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
          <option value="all">All categories</option>
          {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className="inline-select" value={receiptFilter} onChange={(e) => setReceiptFilter(e.target.value)} aria-label="Receipts">
          <option value="all">With or without receipt</option>
          <option value="missing">Missing a receipt</option>
        </select>
        <span style={{ marginLeft: "auto" }} />
        <input ref={snapRef} type="file" accept="image/*" capture="environment" hidden onChange={onSnap} />
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => snapRef.current?.click()} disabled={snapping}>
          <IconCamera size={14} /> {snapping ? "Reading photo…" : "Snap a receipt"}
        </button>
        <button className={"btn btn-sm" + (showForm ? " btn-ghost" : "")} onClick={() => { setShowForm(!showForm); setEditing(null); setPendingReceipts([]); setForm(BLANK); }}>
          {showForm ? "Close form" : <><IconPlus size={14} /> Log expense</>}
        </button>
      </div>

      {showForm && !editing && <div className="card" style={{ marginBottom: 14 }}>{formBody}</div>}

      {editing && (
        <Modal title="Edit expense" onClose={() => { setEditing(null); setForm(BLANK); router.refresh(); }}>
          {formBody}
        </Modal>
      )}

      {filtered.length === 0 && !showForm && (
        <div className="empty">No expenses match. Log flower buys, materials, services, legal fees, payroll — everything.</div>
      )}

      {filtered.length > 0 && (
        <div className="card" style={{ padding: "4px 10px" }}>
          <div className="table-wrap">
            <table className="dtable">
              <thead>
                <tr><th>Date</th><th>What</th><th>Category</th><th>Receipt</th><th className="num">Amount</th><th /></tr>
              </thead>
              <tbody>
                {filtered.map((x) => (
                  <tr key={x.id}>
                    <td>{fmtDate(x.expense_date)}</td>
                    <td>
                      <span style={{ fontWeight: 600 }}>{x.description}</span>
                      {(x.vendor || x.notes) && <div className="sub">{[x.vendor, x.notes].filter(Boolean).join(" — ")}</div>}
                    </td>
                    <td>
                      <span className="pill pill-wine">{catLabel(x.category)}</span>
                      {x.recurring && <span className="pill pill-gold" style={{ marginLeft: 6 }}>Recurring</span>}
                    </td>
                    <td>
                      {receipts[x.id] ? (
                        <span className="receipt-cell">
                          <PhotoThumb id={receipts[x.id].id} alt={`Receipt for ${x.description}`} onClick={() => startEdit(x)} />
                          {receipts[x.id].n > 1 && <span className="muted">+{receipts[x.id].n - 1}</span>}
                        </span>
                      ) : (
                        <button type="button" className="receipt-missing" onClick={() => startEdit(x)} title="Add the receipt">
                          <IconCamera size={13} /> Missing
                        </button>
                      )}
                    </td>
                    <td className="num">
                      <span className="fig" style={{ fontSize: 17 }}>{money(x.amount)}</span>
                      {Number(x.tax_amount) > 0 && <div className="sub">HST {money(x.tax_amount)}</div>}
                      {x.method && <div className="sub">{x.method}</div>}
                    </td>
                    <td className="num">
                      <MoreMenu label="More for this expense" items={[
                        { label: "Edit expense", onClick: () => startEdit(x) },
                        canDelete && { label: "Delete expense", danger: true, onClick: () => removeExpense(x) },
                      ]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
