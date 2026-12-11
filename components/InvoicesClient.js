"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { fmtDate, money, localDateISO } from "./ui";
import { Modal, Segmented, toast, toastUndo } from "./client";
import { MoreMenu } from "./crm/kit";
import { IconPlus } from "./icons";

const KIND_LABEL = { invoice: "Invoice", quote: "Quotation" };
const STATUS_STYLE = {
  draft: "pill-gray", sent: "pill-amber", signed: "pill-amber", accepted: "pill-wine",
  partial: "pill-amber", paid: "pill-green", void: "pill-rust",
  declined: "pill-gray", expired: "pill-gray",
};
const METHODS = [["cash", "Cash"], ["e_transfer", "E-transfer"], ["card", "Card"], ["paypal", "PayPal"], ["other", "Other"]];

/* "Dec 9, 2:14 p.m." for a signing time */
/* the last email about a document, in the list */
const EMAIL_WORDS = {
  quote_sent: "Emailed", invoice_sent: "Emailed", booked: "Booking email sent", receipt: "Receipt emailed",
  balance_before: "Reminder emailed", balance_due: "Reminder emailed", balance_after: "Reminder emailed",
};

function signedShort(ts) {
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function blankForm(defaultTax) {
  return {
    kind: "invoice",
    customer_id: "", customer_name: "", customer_email: "", customer_phone: "", customer_address: "",
    order_id: "", opportunity_id: "",
    items: [{ section: "", name: "", detail: "", qty: 1, price: "" }],
    tax_rate: defaultTax, discount: 0,
    issue_date: localDateISO(),
    due_date: "", event_date: "", deposit_pct: "", notes: "",
  };
}

// A quote past its "valid until" date reads as expired (derived, never written back)
function shownStatus(inv) {
  if (inv.kind === "quote" && ["draft", "sent"].includes(inv.status) && inv.due_date) {
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (String(inv.due_date).slice(0, 10) < today) return "expired";
  }
  return inv.status;
}

// backward-compat: older invoices were saved with {desc, qty, price} only
function normalizeItem(it) {
  return {
    section: it.section || "",
    name: it.name ?? it.desc ?? "",
    detail: it.detail || "",
    qty: it.qty ?? 1,
    price: it.price ?? "",
    ...(it.rental_id ? { rental_id: it.rental_id, rental_date: it.rental_date || "" } : {}),
  };
}

const shortDay = (iso) => {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  return y ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" }) : "";
};

/* under a line with a recipe: what one costs to make, and the margin at this price (staff only) */
function LineCost({ cost }) {
  if (!cost) return null;
  const at = cost.unknown.length ? `at least ${money(cost.cost)}` : money(cost.cost);
  const gaps = cost.unknown.length ? ` No cost yet for ${cost.unknown.slice(0, 2).join(", ")}${cost.unknown.length > 2 ? "…" : ""}.` : "";
  return (
    <div className={"line-cost" + (cost.low ? " low" : "")} title={`From the recipe for ${cost.recipe}`}>
      Costs {at} to make
      {cost.margin !== null ? ` · ${cost.margin}% margin${cost.low ? `, under your ${cost.floor}%` : ""}` : ""}.
      {gaps}
    </div>
  );
}

/* under a rental line: is the piece free on its days? */
function RentalNote({ check }) {
  if (!check) return <span className="muted">Checking…</span>;
  if (check.missing) return <span className="rent-bad">This piece was removed from your rentals.</span>;
  if (check.noDate) return <span className="muted">Add the event date, or a day for this piece, to see if it's free.</span>;
  const days = check.start === check.end ? shortDay(check.start) : `${shortDay(check.start)} to ${shortDay(check.end)}`;
  const firm = check.conflicts.filter((c) => c.status !== "hold").map((c) => c.number);
  const holds = check.conflicts.filter((c) => c.status === "hold").map((c) => c.number);
  if (!check.ok) {
    const booked = firm.length ? `: booked on ${[...new Set(firm)].join(", ")}` : "";
    return <span className="rent-bad">{check.free === 0 ? `Not free ${days}` : `Only ${check.free} of ${check.total} free ${days}`}{booked}.</span>;
  }
  return (
    <span className="rent-ok">
      {check.free} of {check.total} free {days}
      {check.held ? <span className="muted">{` · ${check.held} on hold for ${[...new Set(holds)].join(", ")}`}</span> : null}
    </span>
  );
}

function totalsOf(items, taxRate, discount) {
  const subtotal = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
  const disc = Number(discount) || 0;
  const taxable = Math.max(0, subtotal - disc);
  const tax = taxable * ((Number(taxRate) || 0) / 100);
  return { subtotal, tax, total: taxable + tax };
}

import Photos, { uploadPending } from "./Photos";

export default function InvoicesClient({ prefill, invoices, customers, orders, defaultTax = 13, canDelete = true, termsDays = 14, quoteDays = 30, emailReady = false, rentals = [] }) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [paying, setPaying] = useState(null); // invoice being paid
  const [reading, setReading] = useState(null); // a client's "Ask for changes" message
  const [form, setForm] = useState(blankForm(defaultTax));
  const [payForm, setPayForm] = useState({ amount: "", method: "e_transfer", paid_date: localDateISO(), reference: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [kindFilter, setKindFilter] = useState("all");
  const [pendingPhotos, setPendingPhotos] = useState([]);
  const [photosOnDoc, setPhotosOnDoc] = useState(true);

  const [origin, setOrigin] = useState("");
  useEffect(() => { setOrigin(window.location.origin); }, []);

  // while writing: are the rented pieces free, and what this does to the date limits
  const [capacity, setCapacity] = useState({ rentals: [], limits: [], costs: [] });
  const capKey = showForm || editing ? JSON.stringify([editing?.id || 0, form.event_date, form.items.map((it) => [it.name, it.qty, it.price, it.rental_id || 0, it.rental_date || ""])]) : "";
  useEffect(() => {
    if (!capKey) return undefined;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch("/api/capacity", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
        body: JSON.stringify({ invoice_id: editing?.id || 0, event_date: form.event_date, items: form.items.map((it) => ({ name: it.name, qty: it.qty, price: it.price, rental_id: it.rental_id || 0, rental_date: it.rental_date || "" })) }),
      }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setCapacity({ rentals: d.rentals || [], limits: d.limits || [], costs: d.costs || [] }); }).catch(() => {});
    }, 450);
    return () => { clearTimeout(t); ctl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capKey]);

  // Deep links: ?new=1, ?new=quote, ?customer=ID, ?open=ID (edit straight away)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const n = p.get("new");
    if (n) {
      const f = blankForm(defaultTax);
      if (n === "quote") f.kind = "quote";
      const cid = p.get("customer");
      if (cid) {
        const c = customers.find((x) => String(x.id) === String(cid));
        if (c) {
          f.customer_id = c.id; f.customer_name = c.name;
          f.customer_email = c.email || ""; f.customer_phone = c.phone || "";
        }
      }
      // ?opportunity=ID — quote straight from a sales deal, details pre-filled
      if (prefill) {
        f.kind = n === "1" ? f.kind : "quote";
        f.opportunity_id = prefill.opportunity_id;
        f.customer_id = prefill.customer_id || f.customer_id;
        f.customer_name = prefill.customer_name || f.customer_name;
        f.customer_email = prefill.customer_email || f.customer_email;
        f.customer_phone = prefill.customer_phone || f.customer_phone;
        f.customer_address = prefill.customer_address || f.customer_address;
        f.event_date = prefill.event_date || "";
        f.due_date = prefill.valid_until || "";
        f.deposit_pct = prefill.deposit_pct ?? f.deposit_pct;
        if (prefill.items?.length) f.items = prefill.items;
      }
      setForm(f);
      setShowForm(true);
    }
    const openId = p.get("open");
    if (openId) {
      const inv = invoices.find((x) => String(x.id) === String(openId));
      if (inv) startEdit(inv);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function api(method, body, msg) {
    const res = await fetch("/api/invoices", {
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

  async function emailDoc(inv) {
    const what = inv.kind === "quote" ? "quote" : "invoice";
    if (!inv.customer_email) { toast(`Add the client's email address to the ${what} first (Edit).`, "err"); return; }
    if (!emailReady) { toast("Client emails aren't set up yet. Settings → Emails walks you through it.", "err"); return; }
    if (!window.confirm(`Email ${inv.number} to ${inv.customer_email}?`)) return;
    const res = await fetch("/api/invoices", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: inv.id, email: true }),
    }).catch(() => null);
    const d = res ? await res.json().catch(() => ({})) : { error: "No connection. Check your internet and try again." };
    if (res?.ok) { toast(`Emailed to ${d.to || inv.customer_email}`); router.refresh(); }
    else { toast(d.error || "The email didn't go out. Try again.", "err"); router.refresh(); }
  }

  function removeInvoice(inv) {
    api("DELETE", { id: inv.id }).then((res) => {
      if (res.ok) {
        toastUndo(`${inv.number} moved to trash`, async () => {
          await api("PATCH", { id: inv.id, restore: true }, "Restored");
        });
      } else {
        res.json().then((d) => toast(d.error || "Couldn't delete that.", "err")).catch(() => toast("Couldn't delete that.", "err"));
      }
    });
  }

  function setItem(i, patch) {
    const items = form.items.map((it, idx) => (idx === i ? { ...it, ...patch } : it));
    setForm({ ...form, items });
  }

  function pickCustomer(id) {
    const c = customers.find((x) => String(x.id) === String(id));
    if (c) {
      setForm({
        ...form, customer_id: c.id, customer_name: c.name,
        customer_email: c.email || "", customer_phone: c.phone || "",
      });
    } else {
      setForm({ ...form, customer_id: "" });
    }
  }

  function pickOrder(id) {
    const o = orders.find((x) => String(x.id) === String(id));
    if (o) {
      setForm({
        ...form,
        order_id: o.id,
        customer_id: form.customer_id || o.customer_id || "",
        customer_name: form.customer_name || o.customer_name,
        items: form.items.some((it) => it.name)
          ? form.items
          : [{ section: "", name: o.items_desc || "Floral arrangement", detail: "", qty: 1, price: Number(o.total) || "" }],
      });
    } else {
      setForm({ ...form, order_id: "" });
    }
  }

  async function submit(e) {
    e.preventDefault();
    setError("");
    setSaving(true);
    const isEdit = Boolean(editing);
    const res = await api(
      isEdit ? "PATCH" : "POST",
      isEdit ? { ...form, id: editing.id, edit: true } : form,
      isEdit ? "Saved" : `${KIND_LABEL[form.kind]} created`
    );
    if (res.ok && !isEdit && pendingPhotos.length) {
      const d = await res.clone().json().catch(() => ({}));
      if (d.id) {
        await uploadPending("invoice", d.id, pendingPhotos.map((p) => ({ ...p, on_document: photosOnDoc })));
        router.refresh();
      }
    }
    setSaving(false);
    if (res.ok) {
      setShowForm(false);
      setEditing(null);
      setPendingPhotos([]);
      setForm(blankForm(defaultTax));
    } else {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Could not save.");
    }
  }

  function startEdit(inv) {
    setForm({
      kind: inv.kind,
      customer_id: inv.customer_id || "",
      customer_name: inv.customer_name || "",
      customer_email: inv.customer_email || "",
      customer_phone: inv.customer_phone || "",
      customer_address: inv.customer_address || "",
      order_id: inv.order_id || "",
      opportunity_id: inv.opportunity_id || "",
      items: Array.isArray(inv.items) && inv.items.length
        ? inv.items.map(normalizeItem)
        : [{ section: "", name: "", detail: "", qty: 1, price: "" }],
      tax_rate: inv.tax_rate ?? defaultTax,
      discount: inv.discount ?? 0,
      issue_date: String(inv.issue_date).slice(0, 10),
      due_date: inv.due_date ? String(inv.due_date).slice(0, 10) : "",
      event_date: inv.event_date || "",
      deposit_pct: inv.deposit_pct || "",
      notes: inv.notes || "",
    });
    setEditing(inv);
    setError("");
  }

  function startPay(inv, balance) {
    setPaying(inv);
    setPayForm({
      amount: balance > 0 ? balance.toFixed(2) : "",
      method: "e_transfer",
      paid_date: localDateISO(),
      reference: "",
    });
  }

  async function submitPay(e) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch("/api/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...payForm,
        invoice_id: paying.id,
        order_id: paying.order_id || "",
        customer_name: paying.customer_name,
      }),
    });
    setSaving(false);
    if (res.ok) {
      toast("Payment recorded — invoice status updated");
      setPaying(null);
      router.refresh();
    } else {
      const d = await res.json().catch(() => ({}));
      toast(d.error || "Could not record payment", "err");
    }
  }

  const filtered = useMemo(() => {
    if (kindFilter === "all") return invoices;
    if (kindFilter === "unpaid") {
      return invoices.filter((i) => i.kind === "invoice" && !["paid", "void"].includes(i.status));
    }
    return invoices.filter((i) => i.kind === kindFilter);
  }, [invoices, kindFilter]);

  const t = totalsOf(form.items, form.tax_rate, form.discount);

  const formBody = (
    <form className="stack" onSubmit={submit}>
      {!editing && (
        <div style={{ display: "flex", justifyContent: "center" }}>
          <Segmented
            options={[["invoice", "Invoice"], ["quote", "Quotation"]]}
            value={form.kind}
            onChange={(v) => setForm({ ...form, kind: v })}
          />
        </div>
      )}
      <div className="form-grid-2">
        {customers.length > 0 && (
          <label className="field">
            <span>Existing customer, optional</span>
            <select value={form.customer_id} onChange={(e) => pickCustomer(e.target.value)}>
              <option value="">One-time customer</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <label className="field">
          <span>Link to order, optional</span>
          <select value={form.order_id} onChange={(e) => pickOrder(e.target.value)}>
            <option value="">No linked order</option>
            {orders.map((o) => (
              <option key={o.id} value={o.id}>#{o.id} · {o.customer_name} · {fmtDate(o.delivery_date)}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="form-grid-2">
        <label className="field">
          <span>Bill to — name</span>
          <input value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} required />
        </label>
        <label className="field">
          <span>Email, optional</span>
          <input type="email" value={form.customer_email} onChange={(e) => setForm({ ...form, customer_email: e.target.value })} />
        </label>
      </div>
      <div className="form-grid-2">
        <label className="field">
          <span>Phone, optional</span>
          <input value={form.customer_phone} onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} />
        </label>
        <label className="field">
          <span>Address, optional</span>
          <input value={form.customer_address} onChange={(e) => setForm({ ...form, customer_address: e.target.value })} />
        </label>
      </div>

      <div>
        <span style={{ display: "block", fontSize: 12, fontWeight: 550, color: "var(--ink-soft)", marginBottom: 6 }}>
          Line items
        </span>
        <div className="stack" style={{ gap: 10 }}>
          {form.items.map((it, i) => (
            <div key={i} style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 10 }}>
              <input placeholder="Day / section header, optional — e.g. Friday, August 7, 2026"
                value={it.section} onChange={(e) => setItem(i, { section: e.target.value })}
                style={{ fontSize: 12.5, marginBottom: 8 }} />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 64px 90px 30px", gap: 8, alignItems: "center" }}>
                <input placeholder="Item name — e.g. Bridal Bouquet (Red & White)" value={it.name}
                  onChange={(e) => setItem(i, { name: e.target.value })} />
                <input type="number" min="0" step="1" placeholder="Qty" value={it.qty}
                  onChange={(e) => setItem(i, { qty: e.target.value })} />
                <input type="number" min="0" step="0.01" placeholder="Price" value={it.price}
                  onChange={(e) => setItem(i, { price: e.target.value })} />
                <button type="button" className="modal-x" style={{ width: 26, height: 26, fontSize: 12 }}
                  onClick={() => setForm({ ...form, items: form.items.filter((_, idx) => idx !== i) })}
                  disabled={form.items.length === 1}>
                  ✕
                </button>
              </div>
              <textarea rows={2} placeholder="Description shown under the item name, optional"
                value={it.detail} onChange={(e) => setItem(i, { detail: e.target.value })}
                style={{ marginTop: 8, fontSize: 13 }} />
              <LineCost cost={capacity.costs.find((c) => c.key === String(i))} />
              {it.rental_id ? (
                <div className="rent-line">
                  <span className="rent-tag">Rental</span>
                  <label className="rent-day">
                    <span>for</span>
                    <input type="date" value={it.rental_date || ""} onChange={(e) => setItem(i, { rental_date: e.target.value })}
                      aria-label="Day the piece is used" />
                  </label>
                  {!it.rental_date && <span className="muted rent-hint">empty: the first event day</span>}
                  <span className="rent-note"><RentalNote check={capacity.rentals.find((c) => c.key === String(i))} /></span>
                </div>
              ) : null}
            </div>
          ))}
        </div>
        <div className="line-adds">
          <button type="button" className="btn btn-ghost btn-sm"
            onClick={() => setForm({ ...form, items: [...form.items, { section: "", name: "", detail: "", qty: 1, price: "" }] })}>
            + Add line
          </button>
          {rentals.length > 0 && (
            <select className="inline-select" value="" aria-label="Add a rental"
              onChange={(e) => {
                const r = rentals.find((x) => String(x.id) === e.target.value);
                if (!r) return;
                const line = { section: "", name: r.name, detail: "", qty: 1, price: r.price ?? "", rental_id: r.id, rental_date: "" };
                const blank = form.items.length === 1 && !form.items[0].name;
                setForm({ ...form, items: blank ? [line] : [...form.items, line] });
              }}>
              <option value="">+ Add a rental</option>
              {rentals.map((r) => <option key={r.id} value={r.id}>{r.name}{r.quantity > 1 ? ` (you have ${r.quantity})` : ""}</option>)}
            </select>
          )}
        </div>
      </div>

      <div className="form-grid-2">
        <label className="field">
          <span>Tax rate %</span>
          <input type="number" min="0" step="0.01" value={form.tax_rate}
            onChange={(e) => setForm({ ...form, tax_rate: e.target.value })} />
        </label>
        <label className="field">
          <span>Discount $, optional</span>
          <input type="number" min="0" step="0.01" value={form.discount}
            onChange={(e) => setForm({ ...form, discount: e.target.value })} />
        </label>
      </div>
      <div className="form-grid-2">
        <label className="field">
          <span>Issue date</span>
          <input type="date" value={form.issue_date} onChange={(e) => setForm({ ...form, issue_date: e.target.value })} required />
        </label>
        <label className="field">
          <span>{form.kind === "quote" ? "Valid until" : "Due date"}</span>
          <input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
          {!form.due_date && !editing && (form.kind === "quote" ? quoteDays : termsDays) > 0 && (
            <span className="field-hint">
              Left empty, it's set {form.kind === "quote" ? quoteDays : termsDays} days after the issue date.
            </span>
          )}
        </label>
      </div>
      <div className="form-grid-2">
        <label className="field">
          <span>Event date(s), optional</span>
          <input value={form.event_date} onChange={(e) => setForm({ ...form, event_date: e.target.value })}
            placeholder="e.g. Aug 7 & Aug 8, 2026" />
        </label>
        <label className="field">
          <span>Deposit % to secure booking, optional</span>
          <input type="number" min="0" max="100" step="1" value={form.deposit_pct}
            onChange={(e) => setForm({ ...form, deposit_pct: e.target.value })} placeholder="50" />
        </label>
      </div>
      <label className="field">
        <span>Notes / booking steps, optional — one per line, numbered automatically</span>
        <textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
          placeholder={"Please review the quotation details above for accuracy.\nSend Interac e-Transfer to: hello@petaliqueflora.com\nFinal floral requests must be finalized 14 days prior to the event."} />
      </label>

      <div>
        <span className="field-label">Photos — the inspiration, a mock-up, the venue</span>
        <Photos
          key={editing ? `inv-${editing.id}` : "inv-new"}
          entity="invoice"
          entityId={editing ? editing.id : null}
          kinds={[["reference", "Photos"]]}
          allowDocument
          pending={pendingPhotos}
          onPending={setPendingPhotos}
          compact
          emptyHint={editing
            ? "Open a photo and choose “Show on the quote” to put it on the document the customer sees."
            : "Photos added here can appear on the document the customer opens."}
        />
        {!editing && pendingPhotos.length > 0 && (
          <label className="check-row" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={photosOnDoc} onChange={(e) => setPhotosOnDoc(e.target.checked)} />
            <span>Show {pendingPhotos.length === 1 ? "this photo" : "these photos"} on the {KIND_LABEL[form.kind].toLowerCase()}</span>
          </label>
        )}
      </div>

      <div className="doc-totals" style={{ maxWidth: "none" }}>
        <div className="trow"><span>Subtotal</span><span>{money(t.subtotal)}</span></div>
        {Number(form.discount) > 0 && <div className="trow"><span>Discount</span><span>−{money(form.discount)}</span></div>}
        <div className="trow"><span>Tax ({form.tax_rate || 0}%)</span><span>{money(t.tax)}</span></div>
        <div className="trow grand"><span>Total</span><span>{money(t.total)}</span></div>
      </div>

      {capacity.limits.length > 0 && (
        <ul className="limit-notes" aria-label="Date limits">
          {capacity.limits.map((l) => (
            <li key={l.id} className={l.over ? "over" : l.full ? "full" : "near"}>
              {l.over ? "Over your limit: " : l.full ? "This fills it: " : ""}
              {l.when} would have {l.after} of {l.max} {l.label.toLowerCase()}
              {l.used ? ` (${l.used} booked already)` : ""}.
            </li>
          ))}
        </ul>
      )}
      {error && <div className="error-text">{error}</div>}
      <button className="btn" type="submit" disabled={saving}>
        {saving ? "Saving..." : editing ? "Save changes" : `Create ${KIND_LABEL[form.kind].toLowerCase()}`}
      </button>
    </form>
  );

  return (
    <>
      <div className="toolbar">
        <Segmented
          options={[["all", "All"], ["invoice", "Invoices"], ["quote", "Quotes"], ["unpaid", "Awaiting payment"]]}
          value={kindFilter} onChange={setKindFilter}
        />
        <span style={{ marginLeft: "auto" }} />
        <button className={"btn btn-sm" + (showForm ? " btn-ghost" : "")} onClick={() => { setShowForm(!showForm); setEditing(null); setForm(blankForm(defaultTax)); }}>
          {showForm ? "Close form" : <><IconPlus size={14} /> New invoice or quote</>}
        </button>
      </div>

      {showForm && !editing && <div className="card" style={{ marginBottom: 14 }}>{formBody}</div>}

      {editing && (
        <Modal title={`Edit ${editing.number}`} onClose={() => { setEditing(null); setForm(blankForm(defaultTax)); }}>
          {formBody}
        </Modal>
      )}

      {reading && (
        <Modal title={`Changes asked for — ${reading.number}`} onClose={() => setReading(null)}>
          <p className="muted" style={{ marginTop: 0 }}>
            {reading.customer_name} wrote on the quote link{reading.change_request_at ? `, ${signedShort(reading.change_request_at)}` : ""}:
          </p>
          <blockquote className="change-quote">{reading.change_request}</blockquote>
          <p className="muted">
            Edit the quote to make the changes; saving it clears this message. The client opens the same link to see the new version.
          </p>
          <div className="form-foot">
            <button className="btn btn-ghost" type="button" onClick={() => setReading(null)}>Close</button>
            <button className="btn" type="button" onClick={() => { const inv = reading; setReading(null); startEdit(inv); }}>Edit the quote</button>
          </div>
        </Modal>
      )}

      {paying && (
        <Modal title={`Record payment — ${paying.number}`} onClose={() => setPaying(null)}>
          <form className="stack" onSubmit={submitPay}>
            <div className="form-grid-2">
              <label className="field">
                <span>Amount</span>
                <input type="number" step="0.01" min="0.01" required autoFocus value={payForm.amount}
                  onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} />
              </label>
              <label className="field">
                <span>Method</span>
                <select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                  {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            </div>
            <div className="form-grid-2">
              <label className="field">
                <span>Date received</span>
                <input type="date" value={payForm.paid_date}
                  onChange={(e) => setPayForm({ ...payForm, paid_date: e.target.value })} required />
              </label>
              <label className="field">
                <span>Reference, optional</span>
                <input value={payForm.reference}
                  onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} />
              </label>
            </div>
            <button className="btn" type="submit" disabled={saving}>{saving ? "Saving…" : "Record payment"}</button>
          </form>
        </Modal>
      )}

      {filtered.length === 0 && !showForm && (
        <div className="empty">No documents here yet. Create an invoice or quote to get started.</div>
      )}

      {filtered.length > 0 && (
        <div className="card" style={{ padding: "4px 10px" }}>
          <div className="table-wrap">
            <table className="dtable">
              <thead>
                <tr>
                  <th>Document</th><th>Customer</th><th>Issued</th><th>Due</th>
                  <th className="num">Amount</th><th>Status</th><th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((inv) => {
                  const t2 = totalsOf(Array.isArray(inv.items) ? inv.items : [], inv.tax_rate, inv.discount);
                  const paid = Number(inv.paid) || 0;
                  const balance = Math.max(0, t2.total - paid);
                  const link = `${origin}/i/${inv.token}`;
                  const shown = shownStatus(inv);
                  const statuses = inv.kind === "quote" ? ["draft", "sent", "signed", "accepted", "declined", "expired", "void"] : ["draft", "sent", "partial", "paid", "void"];
                  const cardPaid = (Number(inv.card_cents) || 0) / 100;
                  return (
                    <tr key={inv.id}>
                      <td>
                        <a href={`/i/${inv.token}`} target="_blank" rel="noreferrer" className="rowlink doc-num">{inv.number}</a>
                        <div className="sub">
                          {KIND_LABEL[inv.kind]}
                          {inv.order_id ? <> · <Link href={`/orders/${inv.order_id}`} className="link-green">order {inv.order_id}</Link></> : null}
                          {inv.opportunity_id ? <> · <Link href={`/crm/opportunities/${inv.opportunity_id}`} className="link-green">deal</Link></> : null}
                        </div>
                        {inv.signed_by && (
                          <div className="sub">
                            Signed online{inv.signed_by !== inv.customer_name ? ` by ${inv.signed_by}` : ""}{inv.signed_at ? ` ${signedShort(inv.signed_at)}` : ""}
                          </div>
                        )}
                        {inv.last_email && (
                          <div className={"sub email-line e-" + inv.last_email.status} title={inv.last_email.error || undefined}>
                            {inv.last_email.status === "sent" ? `${EMAIL_WORDS[inv.last_email.kind] || "Emailed"} ${signedShort(inv.last_email.sent_at)}`
                              : inv.last_email.status === "failed" ? "Email didn't go out"
                              : inv.last_email.status === "skipped" ? "Email not sent"
                              : "Email waiting to send"}
                          </div>
                        )}
                        {inv.change_request && (
                          <div className="sub">
                            <button type="button" className="link-btn changes-flag" onClick={() => setReading(inv)}>Changes asked for</button>
                          </div>
                        )}
                      </td>
                      <td>
                        {inv.customer_id
                          ? <Link href={`/customers/${inv.customer_id}`} className="rowlink">{inv.customer_name}</Link>
                          : inv.customer_name}
                      </td>
                      <td>{fmtDate(inv.issue_date)}</td>
                      <td>
                        {inv.due_date ? fmtDate(inv.due_date) : "—"}
                        {inv.kind === "quote" && inv.due_date && <div className="sub">valid until</div>}
                      </td>
                      <td className="num">
                        <span className="fig" style={{ fontSize: 17 }}>{money(t2.total)}</span>
                        {inv.kind === "quote" && cardPaid > 0 && (
                          <div className="sub" style={{ color: "var(--ok)" }}>{money(cardPaid)} paid by card</div>
                        )}
                        {inv.kind === "invoice" && paid > 0 && (
                          <div className="sub" style={{ color: balance > 0 ? "var(--rust)" : "var(--ok)" }}>
                            {balance > 0 ? `${money(balance)} to go` : "settled"}
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={"status-select s-" + shown} title={shown !== inv.status ? `Shown as ${shown} — the valid-until date has passed` : undefined}>
                          <i aria-hidden="true" />
                          <select className="inline-select quiet" aria-label={`Status of ${inv.number}`} value={inv.status}
                            onChange={(e) => api("PATCH", { id: inv.id, status: e.target.value }, "Status updated")}>
                            {statuses.map((st) => <option key={st} value={st}>{st}</option>)}
                          </select>
                        </span>
                      </td>
                      <td className="num">
                        <span className="row-actions">
                          {inv.kind === "invoice" && balance > 0 && (
                            <button className="btn btn-ghost btn-sm" onClick={() => startPay(inv, balance)}>Record payment</button>
                          )}
                          <MoreMenu label={`More for ${inv.number}`} items={[
                            { label: "View or print", href: `/i/${inv.token}`, external: true },
                            !["void", "declined"].includes(inv.status) && !(inv.kind === "quote" && inv.status === "accepted") && {
                              label: inv.last_email?.status === "sent" ? "Email to client again" : "Email to client", onClick: () => emailDoc(inv),
                            },
                            { label: "Copy share link", onClick: async () => {
                              try { await navigator.clipboard.writeText(link); toast("Share link copied"); }
                              catch { toast("Could not copy the link — open the document and copy it from the address bar.", "err"); }
                            } },
                            inv.kind === "quote" && { label: "Convert to invoice", onClick: async () => {
                              const res = await api("PATCH", { id: inv.id, convert: true });
                              if (res.ok) {
                                const d = await res.json().catch(() => ({}));
                                toast(d.number ? `Converted to ${d.number}` : "Converted to invoice");
                              }
                            } },
                            !inv.order_id && { label: "Create order from this", onClick: async () => {
                              const res = await api("PATCH", { id: inv.id, convertToOrder: true });
                              const d = await res.json().catch(() => ({}));
                              if (res.ok) toast(d.orderId ? `Order #${d.orderId} created` : "Order created");
                              else toast(d.error || "Could not create an order from this document.", "err");
                            } },
                            { label: "Edit", onClick: () => startEdit(inv) },
                            canDelete && { label: "Delete", danger: true, onClick: () => removeInvoice(inv) },
                          ]} />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
