"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { fmtDate, money, StatusPill, localDateISO } from "./ui";
import { Modal, Segmented, CopyButton, toast, toastUndo } from "./client";
import { IconLink, IconTrash, IconPlus, IconCamera } from "./icons";
import OrderForm, { blankOrder, orderToForm } from "./OrderForm";

const DELIVERY_STATUSES = [
  ["pending", "Pending"], ["confirmed", "Confirmed"], ["prepping", "Prepping"],
  ["out_for_delivery", "Out for delivery"], ["delivered", "Delivered"], ["cancelled", "Cancelled"],
];
const PICKUP_STATUSES = [
  ["pending", "Pending"], ["confirmed", "Confirmed"], ["prepping", "Prepping"],
  ["ready_for_pickup", "Ready for pickup"], ["picked_up", "Picked up"], ["cancelled", "Cancelled"],
];
const PAYMENTS = [["unpaid", "Unpaid"], ["deposit", "Deposit"], ["paid", "Paid"]];

/* Board columns are fulfillment-neutral; drops map to the right status per order. */
const BOARD_COLS = [
  { key: "pending", label: "Pending" },
  { key: "confirmed", label: "Confirmed" },
  { key: "prepping", label: "Prepping" },
  { key: "ready", label: "Ready / en route" },
  { key: "done", label: "Completed" },
];
const colOf = (status) => {
  if (["out_for_delivery", "ready_for_pickup"].includes(status)) return "ready";
  if (["delivered", "picked_up"].includes(status)) return "done";
  return status;
};
const statusFor = (colKey, order) => {
  const pickup = (order.fulfillment_type || "delivery") === "pickup";
  if (colKey === "ready") return pickup ? "ready_for_pickup" : "out_for_delivery";
  if (colKey === "done") return pickup ? "picked_up" : "delivered";
  return colKey;
};

export default function OrdersClient({ orders, customers, users, photoCounts = {}, proof = {}, canDelete = true }) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [presetCustomer, setPresetCustomer] = useState(null);
  const [q, setQ] = useState("");
  const [view, setView] = useState("open"); // open | all | webform | overdue | today | unpaid
  const [layout, setLayout] = useState("list"); // list | board | calendar
  const [fulfilFilter, setFulfilFilter] = useState("all");
  const [dragId, setDragId] = useState(null);
  const [dropCol, setDropCol] = useState(null);
  const [calBase, setCalBase] = useState(() => { const d = new Date(); return [d.getFullYear(), d.getMonth()]; });

  const today = localDateISO();
  const [origin, setOrigin] = useState("");

  // Deep-link support: /orders?new=1, ?customer=ID, ?filter=overdue, ?view=board
  useEffect(() => {
    setOrigin(window.location.origin);
    const p = new URLSearchParams(window.location.search);
    if (p.get("new")) setShowForm(true);
    const cid = p.get("customer");
    if (cid) {
      const c = customers.find((x) => String(x.id) === String(cid));
      if (c) { setPresetCustomer(c); setShowForm(true); }
    }
    const f = p.get("filter");
    if (f && ["open", "all", "webform", "store", "check", "overdue", "today", "unpaid"].includes(f)) setView(f);
    const l = p.get("layout");
    if (l && ["list", "board", "calendar"].includes(l)) setLayout(l);
  }, [customers]);

  async function api(method, body, msg) {
    const res = await fetch("/api/orders", {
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

  function removeOrder(o) {
    api("DELETE", { id: o.id }).then((res) => {
      if (res.ok) {
        toastUndo(`Order #${o.id} moved to trash`, async () => {
          await api("PATCH", { id: o.id, restore: true }, "Order restored");
        });
      } else {
        res.json().then((d) => toast(d.error || "Couldn't delete that.", "err")).catch(() => toast("Couldn't delete that.", "err"));
      }
    });
  }

  const filtered = useMemo(() => {
    let list = orders;
    if (view === "open") list = list.filter((o) => !["delivered", "picked_up", "cancelled"].includes(o.status));
    if (view === "webform") list = list.filter((o) => o.source === "webform" && o.status === "pending");
    if (view === "store") list = list.filter((o) => o.source === "shopify");
    if (view === "check") list = list.filter((o) => o.needs_check && !["delivered", "picked_up", "cancelled"].includes(o.status));
    if (view === "overdue") list = list.filter((o) => String(o.delivery_date).slice(0, 10) < today && !["delivered", "picked_up", "cancelled"].includes(o.status));
    if (view === "today") list = list.filter((o) => String(o.delivery_date).slice(0, 10) === today && !["delivered", "picked_up", "cancelled"].includes(o.status));
    if (view === "unpaid") list = list.filter((o) => o.payment_status !== "paid" && o.status !== "cancelled");
    if (fulfilFilter !== "all") list = list.filter((o) => (o.fulfillment_type || "delivery") === fulfilFilter);
    if (q.trim()) {
      const s = q.trim().toLowerCase();
      list = list.filter((o) =>
        [o.customer_name, o.phone, o.items_desc, o.address, o.notes, o.occasion, o.assigned_name, `#${o.id}`,
          o.recipient_name, o.card_message, o.external_name]
          .filter(Boolean).some((v) => String(v).toLowerCase().includes(s))
      );
    }
    return list;
  }, [orders, q, view, fulfilFilter, today]);

  /* ---------------- board view ---------------- */
  function onDropTo(colKey) {
    if (dragId == null) return;
    const o = orders.find((x) => x.id === dragId);
    setDragId(null);
    setDropCol(null);
    if (!o) return;
    const next = statusFor(colKey, o);
    if (next !== o.status) api("PATCH", { id: o.id, status: next }, `Moved to ${BOARD_COLS.find((c) => c.key === colKey).label}`);
  }

  const board = (
    <div className="board">
      {BOARD_COLS.map((col) => {
        const cards = filtered.filter((o) => o.status !== "cancelled" && colOf(o.status) === col.key);
        return (
          <div key={col.key}
            className={"board-col" + (dropCol === col.key ? " drop" : "")}
            onDragOver={(e) => { e.preventDefault(); setDropCol(col.key); }}
            onDragLeave={() => setDropCol((c) => (c === col.key ? null : c))}
            onDrop={() => onDropTo(col.key)}>
            <div className="board-col-head">
              {col.label}
              <span className="board-count">{cards.length}</span>
            </div>
            {cards.length === 0 && <div className="board-empty">Drop orders here</div>}
            {cards.map((o) => {
              const d = String(o.delivery_date).slice(0, 10);
              return (
                <Link href={`/orders/${o.id}`} key={o.id}
                  className={"board-card" + (dragId === o.id ? " dragging" : "")}
                  draggable
                  onDragStart={(e) => { setDragId(o.id); e.dataTransfer.effectAllowed = "move"; }}
                  onDragEnd={() => { setDragId(null); setDropCol(null); }}>
                  <div className="board-card-title">#{o.id} · {o.customer_name}</div>
                  <div className="board-card-sub">
                    {fmtDate(o.delivery_date)}{o.delivery_time ? ` · ${o.delivery_time}` : ""}
                    {Number(o.total) > 0 ? ` · ${money(o.total)}` : ""}
                  </div>
                  <div className="board-card-foot">
                    <span className={"pill " + ((o.fulfillment_type || "delivery") === "pickup" ? "pill-green" : "pill-wine")}>
                      {(o.fulfillment_type || "delivery") === "pickup" ? "Pickup" : "Delivery"}
                    </span>
                    {d < today && col.key !== "done" && <span className="pill pill-rust">Overdue</span>}
                    {d === today && col.key !== "done" && <span className="pill pill-amber">Today</span>}
                    {o.payment_status === "paid"
                      ? <span className="pill pill-green">Paid</span>
                      : o.payment_status === "deposit"
                        ? <span className="pill pill-amber">Deposit</span>
                        : <span className="pill pill-gray">Unpaid</span>}
                  </div>
                </Link>
              );
            })}
          </div>
        );
      })}
    </div>
  );

  /* ---------------- calendar view ---------------- */
  const [calY, calM] = calBase;
  const calendar = (() => {
    const first = new Date(calY, calM, 1);
    const startDow = first.getDay();
    const daysInMonth = new Date(calY, calM + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < startDow; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    const byDay = {};
    for (const o of filtered) {
      const key = String(o.delivery_date).slice(0, 10);
      (byDay[key] = byDay[key] || []).push(o);
    }
    const monthLabel = first.toLocaleDateString("en-CA", { month: "long", year: "numeric" });
    return (
      <div className="card">
        <div className="cal-head">
          <button className="btn btn-ghost btn-sm" onClick={() => setCalBase(calM === 0 ? [calY - 1, 11] : [calY, calM - 1])}>Previous</button>
          <div className="cal-month">{monthLabel}</div>
          <button className="btn btn-ghost btn-sm" onClick={() => setCalBase(calM === 11 ? [calY + 1, 0] : [calY, calM + 1])}>Next</button>
        </div>
        <div className="cal-grid">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div className="cal-dow" key={d}>{d}</div>)}
          {cells.map((d, i) => {
            if (d === null) return <div key={`e${i}`} className="cal-day dim" />;
            const key = `${calY}-${String(calM + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
            const evts = byDay[key] || [];
            return (
              <div key={key} className={"cal-day" + (key === today ? " today" : "")}>
                <div className="cal-day-num">{d}</div>
                {evts.slice(0, 3).map((o) => {
                  const done = ["delivered", "picked_up", "cancelled"].includes(o.status);
                  const cls = done ? "ev-done" : key < today ? "ev-overdue" : (o.fulfillment_type || "delivery") === "pickup" ? "ev-pickup" : "";
                  return (
                    <Link key={o.id} href={`/orders/${o.id}`} className={"cal-event " + cls}
                      title={`#${o.id} ${o.customer_name}${o.delivery_time ? ` at ${o.delivery_time}` : ""}`}>
                      {o.delivery_time ? `${o.delivery_time.slice(0, 5)} ` : ""}{o.customer_name}
                    </Link>
                  );
                })}
                {evts.length > 3 && <div className="cal-more">+{evts.length - 3} more</div>}
              </div>
            );
          })}
        </div>
      </div>
    );
  })();

  /* ---------------- list view ---------------- */
  /* list view: orders strung by day, each one a ticket with a torn-off stub */
  const dayGroups = useMemo(() => {
    const groups = [];
    for (const o of filtered) {
      const d = String(o.delivery_date).slice(0, 10);
      const done = ["delivered", "picked_up", "cancelled"].includes(o.status);
      const key = (done ? "done:" : "open:") + d;
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key, d, done, orders: [] }; groups.push(g); }
      g.orders.push(o);
    }
    return groups;
  }, [filtered]);

  function dayTitle(d) {
    const tomorrow = localDateISO(1);
    if (d === today) return "Today";
    if (d === tomorrow) return "Tomorrow";
    const dt = new Date(d + "T12:00:00");
    const diff = Math.round((dt - new Date(today + "T12:00:00")) / 86400000);
    if (diff > 1 && diff < 7) return dt.toLocaleDateString("en-CA", { weekday: "long" });
    return dt.toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", year: dt.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined });
  }

  const list = (
    <div>
      {dayGroups.map((g, gi) => {
        const late = !g.done && g.d < today;
        const total = g.orders.reduce((t, o) => t + (Number(o.total) || 0), 0);
        const firstDone = g.done && (gi === 0 || !dayGroups[gi - 1].done);
        return (
          <section className="day-group" key={g.key}>
            {firstDone && <div className="strip-label" style={{ marginTop: 10 }}>Finished and cancelled</div>}
            <div className={"day-head" + (late ? " is-late" : g.d === today && !g.done ? " is-today" : "")}>
              <span className="day-name">{late ? `Past due · ${dayTitle(g.d)}` : dayTitle(g.d)}</span>
              <span className="day-meta">
                {new Date(g.d + "T12:00:00").toLocaleDateString("en-CA", { month: "long", day: "numeric" })}
                {", "}{g.orders.length} order{g.orders.length === 1 ? "" : "s"}
              </span>
              {!g.done && g.orders.some((o) => (o.fulfillment_type || "delivery") === "delivery" && !["cancelled", "delivered"].includes(o.status)) && (
                <Link className="day-cards" href={`/orders/runs?date=${g.d}`}>Plan delivery runs</Link>
              )}
              {!g.done && g.orders.some((o) => o.card_message && o.status !== "cancelled") && (
                <Link className="day-cards" href={`/orders/cards?date=${g.d}`}>
                  Print {g.orders.filter((o) => o.card_message && o.status !== "cancelled").length} card{g.orders.filter((o) => o.card_message && o.status !== "cancelled").length === 1 ? "" : "s"}
                </Link>
              )}
              {total > 0 && <span className="day-total">{money(total)}</span>}
            </div>
            <div className="tickets">
              {g.orders.map((o) => {
                const done = ["delivered", "picked_up", "cancelled"].includes(o.status);
                const isPickup = (o.fulfillment_type || "delivery") === "pickup";
                const statuses = isPickup ? PICKUP_STATUSES : DELIVERY_STATUSES;
                return (
                  <article className={"ticket" + (done ? " is-done" : "")} key={o.id}
                    onClick={(e) => {
                      if (e.target.closest("select,button,a,input,label")) return;
                      router.push(`/orders/${o.id}`);
                    }}>
                    <div className="ticket-stub">
                      {o.delivery_time
                        ? <span className="ticket-time">{o.delivery_time}</span>
                        : o.ext_data?.snap && /Delivery window: ([^·]+)/.test(o.notes || "")
                          ? <span className="ticket-time">{(o.notes.match(/Delivery window: ([^·]+)/) || [])[1].trim()}</span>
                          : <span className="ticket-time none">any time</span>}
                      <span className={"ticket-kind" + (isPickup ? " pickup" : "")}>{isPickup ? "Pickup" : "Delivery"}</span>
                      <Link href={`/orders/${o.id}`} className="ticket-no">No. {o.id}</Link>
                    </div>
                    <div className="ticket-body">
                      <div className="ticket-top">
                        <div className="ticket-who">
                          <div className="ticket-name">
                            {o.customer_id
                              ? <Link href={`/customers/${o.customer_id}`}>{o.customer_name}</Link>
                              : o.customer_name}
                            {o.source === "webform" && o.status === "pending" && <span className="pill pill-gold" style={{ marginLeft: 8, verticalAlign: 2 }}>New request</span>}
                            {o.source === "shopify" && <span className="pill pill-gray store-pill" title="Placed on the online store">{o.external_name ? `Store ${o.external_name}` : "Online store"}</span>}
                            {o.needs_check && !done && <span className="pill pill-gold" title={o.needs_check} style={{ marginLeft: 6, verticalAlign: 2 }}>Check</span>}
                          </div>
                          {o.items_desc && <div className="ticket-items">{o.items_desc}</div>}
                          {(o.recipient_name && o.recipient_name !== o.customer_name || o.card_message) && (
                            <div className="ticket-gift">
                              {o.recipient_name && o.recipient_name !== o.customer_name && <span className="ticket-for">For {o.recipient_name}</span>}
                              {o.card_message && <span className="ticket-card" title={o.card_message}>Card: “{o.card_message.length > 90 ? `${o.card_message.slice(0, 88)}…` : o.card_message}”</span>}
                            </div>
                          )}
                          <div className="ticket-meta">
                            {!isPickup && o.address && <span>{o.address}</span>}
                            {o.phone && <span>{o.phone}</span>}
                            {o.occasion && <span>{o.occasion}</span>}
                            {o.notes && <span>Note: {o.notes}</span>}
                            {photoCounts[o.id] > 0 && (
                              <Link href={`/orders/${o.id}`} className="ticket-photos" title={proof[o.id] ? "Has a delivery photo" : "Photos on this order"}>
                                <IconCamera size={13} /> {photoCounts[o.id]}{proof[o.id] ? " · proof" : ""}
                              </Link>
                            )}
                          </div>
                        </div>
                        <div className="ticket-figs">
                          {Number(o.total) > 0 && <span className="ticket-amt">{money(o.total)}</span>}
                          <StatusPill status={o.status} />
                          {o.payment_status !== "paid" && o.status !== "cancelled" && (
                            <span className={"pill " + (o.payment_status === "partial" || o.payment_status === "deposit" ? "pill-gold" : "pill-gray")}>
                              {PAYMENTS.find(([v]) => v === o.payment_status)?.[1] || o.payment_status}
                            </span>
                          )}
                          {o.payment_status === "paid" && <span className="pill pill-green">Paid</span>}
                        </div>
                      </div>
                      <div className="order-actions">
                        <span className="lbl">Status</span>
                        <select className="inline-select quiet" aria-label={`Status of order #${o.id}`} value={o.status}
                          onChange={(e) => api("PATCH", { id: o.id, status: e.target.value }, "Status updated")}>
                          {statuses.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                        <span className="lbl">Payment</span>
                        <select className="inline-select quiet" aria-label={`Payment status of order #${o.id}`} value={o.payment_status}
                          onChange={(e) => api("PATCH", { id: o.id, payment_status: e.target.value }, "Payment status updated")}>
                          {PAYMENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                        <span className="lbl">Sold by</span>
                        <select className="inline-select quiet" aria-label={`Who sold order #${o.id}`} value={o.assigned_user_id || ""}
                          onChange={(e) => api("PATCH", { id: o.id, assigned_user_id: e.target.value || null }, "Assignment updated")}>
                          <option value="">Unassigned</option>
                          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                        </select>
                        <span className="spacer" />
                        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(o)}>Edit</button>
                        {canDelete && (
                          <button className="icon-btn danger" onClick={() => removeOrder(o)}
                            title={`Delete order #${o.id}`} aria-label={`Delete order #${o.id}`}>
                            <IconTrash size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );

  return (
    <>
      <div className="toolbar">
        <div className="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" />
          </svg>
          <input placeholder="Search orders…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Segmented
          options={[["list", "List"], ["board", "Board"], ["calendar", "Calendar"]]}
          value={layout} onChange={setLayout}
        />
        <select className="inline-select" value={view} onChange={(e) => setView(e.target.value)}>
          <option value="open">Open orders</option>
          <option value="all">All orders</option>
          <option value="webform">New web inquiries</option>
          <option value="store">From the online store</option>
          <option value="check">Need a check</option>
          <option value="overdue">Overdue</option>
          <option value="today">Due today</option>
          <option value="unpaid">Not fully paid</option>
        </select>
        <select className="inline-select" value={fulfilFilter} onChange={(e) => setFulfilFilter(e.target.value)}>
          <option value="all">Delivery + pickup</option>
          <option value="delivery">Delivery only</option>
          <option value="pickup">Pickup only</option>
        </select>
        <span style={{ marginLeft: "auto" }} />
        <span className="order-form-link" title={`${origin}/order`}>
          <IconLink size={13} />
          <CopyButton text={`${origin}/order`} label="Copy order form link" small />
        </span>
        <button className={"btn btn-sm" + (showForm ? " btn-ghost" : "")} onClick={() => { setShowForm(!showForm); setEditing(null); }}>
          {showForm ? "Close form" : <><IconPlus size={14} /> New order</>}
        </button>
      </div>

      {showForm && !editing && (
        <div className="card" style={{ marginBottom: 14 }}>
          <OrderForm
            initial={blankOrder(presetCustomer)}
            customers={customers}
            users={users}
            onDone={() => setShowForm(false)}
          />
        </div>
      )}

      {editing && (
        <Modal title={`Edit order #${editing.id} — ${editing.customer_name}`} onClose={() => setEditing(null)}>
          <OrderForm
            initial={orderToForm(editing)}
            editingId={editing.id}
            customers={customers}
            users={users}
            onDone={() => setEditing(null)}
          />
        </Modal>
      )}

      {filtered.length === 0 && !showForm && (
        <div className="empty">No orders match these filters. Try “All orders”, or add a new one.</div>
      )}

      {layout === "list" && list}
      {layout === "board" && board}
      {layout === "calendar" && calendar}
    </>
  );
}
