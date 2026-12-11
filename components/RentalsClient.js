"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "./client";
import { money } from "./ui";

const shortDay = (iso) => {
  const [y, m, d] = String(iso || "").slice(0, 10).split("-").map(Number);
  if (!y) return "";
  const year = y !== new Date().getFullYear() ? { year: "numeric" } : {};
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", ...year, timeZone: "UTC" });
};
const addDays = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const span = (b) => (b.start_date === b.end_date ? shortDay(b.start_date) : `${shortDay(b.start_date)} to ${shortDay(b.end_date)}`);

async function call(method, body) {
  const res = await fetch("/api/rentals", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : { error: "No connection. Check your internet and try again." };
  return { ok: !!res?.ok, data };
}

const blank = { name: "", quantity: "1", days_before: "0", days_after: "1", price: "", notes: "" };
const toForm = (r) => ({
  name: r.name, quantity: String(r.quantity), days_before: String(r.days_before), days_after: String(r.days_after),
  price: r.price === null || r.price === undefined ? "" : String(Number(r.price)), notes: r.notes || "",
});

function PieceForm({ initial, onSave, onCancel, busy, submit }) {
  const [f, setF] = useState(initial);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="piece-form" onSubmit={(e) => { e.preventDefault(); onSave(f); }}>
      <label className="field piece-name"><span>Piece</span><input value={f.name} maxLength={80} onChange={set("name")} placeholder="Flower wall, gold arch, bloom bar…" required /></label>
      <label className="field"><span>How many you have</span><input type="number" min={1} max={999} value={f.quantity} onChange={set("quantity")} /></label>
      <label className="field"><span>Away days before</span><input type="number" min={0} max={14} value={f.days_before} onChange={set("days_before")} /></label>
      <label className="field"><span>Away days after</span><input type="number" min={0} max={14} value={f.days_after} onChange={set("days_after")} /></label>
      <label className="field"><span>Price per event</span><input type="number" min={0} step="0.01" value={f.price} onChange={set("price")} placeholder="Optional" /></label>
      <label className="field piece-notes"><span>Notes</span><input value={f.notes} maxLength={300} onChange={set("notes")} placeholder="Needs a van; set-up takes 2 hours" /></label>
      <p className="field-hint piece-hint">
        A booking keeps the piece away from the days before the event to the days after, so the same piece can't be promised twice.
      </p>
      <div className="form-foot">
        {onCancel && <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>}
        <button type="submit" className="btn btn-sm" disabled={busy}>{submit}</button>
      </div>
    </form>
  );
}

function BookingRow({ b, action, busy, onAct }) {
  return (
    <li className="rent-row">
      <div className="rent-row-main">
        <div><strong>{b.quantity > 1 ? `${b.quantity} × ` : ""}{b.item_name}</strong> <span className="muted">· {b.customer_name || "No client"}</span></div>
        <div className="muted rent-row-sub">
          {span(b)}
          {b.number ? <> · <a className="link-green" href={`/i/${b.token}`} target="_blank" rel="noreferrer">{b.number}</a></> : null}
          {b.order_id ? <> · <a className="link-green" href={`/orders/${b.order_id}`}>Order #{b.order_id}</a></> : null}
        </div>
      </div>
      {action && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onAct(b, action.status)}>{action.label}</button>}
    </li>
  );
}

export default function RentalsClient({ items, bookings, ahead: nextRows = [], today, ready }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(items.length === 0);
  const [editing, setEditing] = useState(0);

  if (!ready) return <p className="muted">The app is updating. Reload in a minute.</p>;

  const week = addDays(today, 7);
  const goingOut = bookings.filter((b) => b.status === "booked" && b.start_date <= week);
  const comingBack = bookings.filter((b) => b.status === "out");
  const ahead = bookings.filter((b) => (b.status === "booked" || b.status === "hold") && b.start_date > week);
  const recentBack = bookings.filter((b) => b.status === "back");

  async function save(f, id) {
    setBusy(true);
    const r = await call(id ? "PATCH" : "POST", { ...(id ? { id } : {}), ...f });
    setBusy(false);
    if (!r.ok) { toast(r.data.error || "Couldn't save.", "err"); return; }
    toast(id ? "Saved" : `${f.name} added`);
    setAdding(false);
    setEditing(0);
    router.refresh();
  }

  async function act(b, status) {
    setBusy(true);
    const r = await call("PATCH", { booking: b.id, status });
    setBusy(false);
    if (!r.ok) { toast(r.data.error || "Couldn't save.", "err"); return; }
    toast(status === "out" ? `${b.item_name} is out` : status === "back" ? `${b.item_name} is back` : "Undone");
    router.refresh();
  }

  async function remove(item) {
    if (!window.confirm(`Remove ${item.name} from your rentals? Bookings already made stay.`)) return;
    setBusy(true);
    const r = await call("DELETE", { id: item.id });
    setBusy(false);
    if (!r.ok) { toast(r.data.error || "Couldn't remove it.", "err"); return; }
    toast(r.data.upcoming ? `${item.name} removed. It's still on ${r.data.upcoming} upcoming booking${r.data.upcoming === 1 ? "" : "s"}.` : `${item.name} removed`);
    router.refresh();
  }

  return (
    <>
      <div className="rent-week">
        <section className="card">
          <div className="card-title">Going out<small>this week</small></div>
          {goingOut.length === 0 ? <p className="muted rent-empty">Nothing booked to go out in the next 7 days.</p> : (
            <ul className="rent-list">
              {goingOut.map((b) => (
                <BookingRow key={b.id} b={{ ...b, item_name: b.item_name + (b.start_date < today ? " (late)" : "") }}
                  action={{ status: "out", label: "Out" }} busy={busy} onAct={act} />
              ))}
            </ul>
          )}
        </section>
        <section className="card">
          <div className="card-title">Out now<small>back by the end date</small></div>
          {comingBack.length === 0 ? <p className="muted rent-empty">Nothing is out.</p> : (
            <ul className="rent-list">
              {comingBack.map((b) => (
                <BookingRow key={b.id} b={{ ...b, item_name: b.item_name + (b.end_date < today ? " (overdue)" : "") }}
                  action={{ status: "back", label: "Back" }} busy={busy} onAct={act} />
              ))}
            </ul>
          )}
          {recentBack.length > 0 && (
            <details className="rent-recent">
              <summary>Back this week ({recentBack.length})</summary>
              <ul className="rent-list">
                {recentBack.map((b) => <BookingRow key={b.id} b={b} action={{ status: "out", label: "Undo" }} busy={busy} onAct={act} />)}
              </ul>
            </details>
          )}
        </section>
      </div>

      <section className="card">
        <div className="card-title">
          Your rentals
          <span className="spacer" />
          {!adding && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}>Add a piece</button>}
        </div>
        {adding && <PieceForm initial={blank} busy={busy} submit="Add it" onSave={(f) => save(f)} onCancel={items.length ? () => setAdding(false) : null} />}
        {items.length > 0 && (
          <div className="table-wrap">
            <table className="dtable pieces">
              <thead><tr><th>Piece</th><th className="num">You have</th><th>Away</th><th className="num">Price</th><th>Next booking</th><th /></tr></thead>
              <tbody>
                {items.map((r) => {
                  const next = nextRows.find((x) => x.item_id === r.id);
                  if (editing === r.id) {
                    return (
                      <tr key={r.id}><td colSpan={6}>
                        <PieceForm initial={toForm(r)} busy={busy} submit="Save" onSave={(f) => save(f, r.id)} onCancel={() => setEditing(0)} />
                      </td></tr>
                    );
                  }
                  return (
                    <tr key={r.id} className={r.active ? "" : "is-off"}>
                      <td><strong>{r.name}</strong>{r.notes ? <div className="muted rent-row-sub">{r.notes}</div> : null}</td>
                      <td className="num">{r.quantity}</td>
                      <td className="muted">{r.days_before ? `${r.days_before} before, ` : ""}{r.days_after} after</td>
                      <td className="num">{r.price === null ? "—" : money(r.price)}</td>
                      <td>{next ? <>{shortDay(next.next)}{next.n > 1 ? <span className="muted">{` and ${next.n - 1} more`}</span> : null}</> : <span className="muted">Nothing booked</span>}</td>
                      <td className="num nowrap">
                        <button type="button" className="link-btn" onClick={() => setEditing(r.id)}>Edit</button>
                        <button type="button" className="link-btn danger" disabled={busy} onClick={() => remove(r)}>Remove</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="field-hint" style={{ marginTop: 12 }}>
          Add a rental to a quote with “+ Add a rental” under its lines. The quote holds it while it's open and books it once it's signed.
        </p>
      </section>

      {ahead.length > 0 && (
        <section className="card">
          <div className="card-title">Booked ahead</div>
          <ul className="rent-list">
            {ahead.map((b) => (
              <li key={b.id} className="rent-row">
                <div className="rent-row-main">
                  <div><strong>{b.quantity > 1 ? `${b.quantity} × ` : ""}{b.item_name}</strong> <span className="muted">· {b.customer_name || "No client"}</span></div>
                  <div className="muted rent-row-sub">{span(b)}{b.number ? ` · ${b.number}` : ""}</div>
                </div>
                <span className={"status " + (b.status === "hold" ? "st-warn" : "st-active")}><i />{b.status === "hold" ? "On hold (quote open)" : "Booked"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
