"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast, CopyButton } from "./client";
import { StatusPill } from "./ui";
import { groupByArea, windowOf, postalArea, mapsRouteUrl, reasonLabel, telHref } from "@/lib/runs-shared.js";

const dayShort = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { weekday: "short", day: "numeric", timeZone: "UTC" });
};
const dayLong = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
};
const addDays = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const timeOf = (ts) => {
  const d = new Date(ts);
  return isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: "America/Toronto" });
};
const who = (o) => o.recipient_name || o.customer_name;
const street = (address) => String(address || "").split(",")[0] || "No address";

async function call(method, body) {
  const res = await fetch("/api/runs", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : { error: "No connection. Check your internet and try again." };
  return { ok: !!res?.ok, data };
}

/* A run: its courier, their link, and the stops in order. */
function RunCard({ run, stops, base, studio, selected, onAdd, busy, setBusy }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: run.name, courier_name: run.courier_name, courier_phone: run.courier_phone });
  const link = `${base}/r/${run.token}`;
  const delivered = stops.filter((s) => s.status === "delivered").length;
  const failed = stops.filter((s) => s.status === "failed").length;
  const pending = stops.filter((s) => s.status === "pending");
  const route = mapsRouteUrl(pending.map((s) => s.address), studio.address);
  const first = String(run.courier_name || "").split(" ")[0];
  const sms = telHref(run.courier_phone)
    ? `sms:${run.courier_phone.replace(/[^\d+]/g, "")}?&body=${encodeURIComponent(`Hi${first ? ` ${first}` : ""}, here are your deliveries for ${dayLong(String(run.run_date).slice(0, 10))}: ${link}`)}`
    : "";

  async function act(body, ok) {
    setBusy(true);
    const r = await call("PATCH", { id: run.id, ...body });
    setBusy(false);
    if (r.ok) { if (ok) toast(typeof ok === "function" ? ok(r.data) : ok); router.refresh(); return true; }
    toast(r.data.error || "That didn't save. Try again.", "err");
    return false;
  }

  async function move(i, dir) {
    const ids = pending.map((s) => s.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    const done = stops.filter((s) => s.status !== "pending").map((s) => s.id);
    await act({ order: [...done, ...ids] });
  }

  async function remove() {
    if (!window.confirm(`Delete ${run.name}? Its link stops working, and deliveries not done yet go back to “To plan”.`)) return;
    setBusy(true);
    const r = await call("DELETE", { id: run.id });
    setBusy(false);
    if (r.ok) { toast(`${run.name} deleted`); router.refresh(); } else toast(r.data.error || "Couldn't delete it.", "err");
  }

  return (
    <section className="card run-card">
      {editing ? (
        <form className="run-edit" onSubmit={async (e) => { e.preventDefault(); if (await act(form, "Saved")) setEditing(false); }}>
          <label className="field"><span>Run</span><input value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="field"><span>Courier</span><input value={form.courier_name} maxLength={80} onChange={(e) => setForm({ ...form, courier_name: e.target.value })} placeholder="Their name" /></label>
          <label className="field"><span>Their phone</span><input value={form.courier_phone} maxLength={40} inputMode="tel" onChange={(e) => setForm({ ...form, courier_phone: e.target.value })} placeholder="647-555-0100" /></label>
          <div className="form-foot">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
            <button type="submit" className="btn btn-sm" disabled={busy}>Save</button>
          </div>
        </form>
      ) : (
        <div className="run-card-head">
          <div>
            <h3 className="run-card-title">{run.name}</h3>
            <div className="muted run-card-sub">
              {run.courier_name || "No courier yet"}{run.courier_phone ? ` · ${run.courier_phone}` : ""}
              {" · "}{stops.length} stop{stops.length === 1 ? "" : "s"}
              {delivered ? ` · ${delivered} delivered` : ""}{failed ? ` · ${failed} couldn't` : ""}
            </div>
          </div>
          <button type="button" className="link-btn" onClick={() => setEditing(true)}>Edit</button>
        </div>
      )}

      <div className="run-link-row">
        <code className="webhook-url" title={link}>{link}</code>
        <div className="run-link-actions">
          <CopyButton text={link} small label="Copy link" toastText="Courier link copied" />
          {sms && <a className="btn btn-ghost btn-sm" href={sms}>Text it to {first || "them"}</a>}
          <a className="btn btn-ghost btn-sm" href={link} target="_blank" rel="noreferrer">Open</a>
        </div>
        <div className="muted run-opened">{run.opened_at ? `They opened it at ${timeOf(run.opened_at)}`.replace(/([^.])$/, "$1.") : "Not opened yet."}</div>
      </div>

      <ol className="run-stops">
        {stops.map((s) => {
          const i = pending.indexOf(s);
          const w = windowOf(s).label;
          return (
            <li key={s.id} className={"run-stop-row s-" + s.status}>
              <span className="run-stop-n">{stops.indexOf(s) + 1}</span>
              <div className="run-stop-text">
                <Link href={`/orders/${s.order_id}`} className="rowlink">{who(s)}</Link>
                <span className="muted"> · {street(s.address)}{postalArea(s.address) ? ` · ${postalArea(s.address)}` : ""}{w ? ` · ${w}` : ""}</span>
                {s.status === "delivered" && <div className="run-stop-state ok">Delivered {timeOf(s.done_at)}{s.photo_token ? " with a photo" : ""}{s.note ? ` · “${s.note}”` : ""}</div>}
                {s.status === "failed" && <div className="run-stop-state bad">Couldn't deliver: {reasonLabel(s.reason)}{s.note ? ` · “${s.note}”` : ""}</div>}
              </div>
              {s.status === "pending" && (
                <span className="run-stop-tools">
                  <button type="button" className="icon-btn" aria-label="Earlier" disabled={busy || i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="icon-btn" aria-label="Later" disabled={busy || i === pending.length - 1} onClick={() => move(i, 1)}>↓</button>
                  <button type="button" className="icon-btn" aria-label={`Take ${who(s)} off this run`} disabled={busy}
                    onClick={() => act({ remove: s.order_id }, "Taken off the run")}>×</button>
                </span>
              )}
            </li>
          );
        })}
      </ol>

      <div className="run-card-foot">
        {selected.length > 0 && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onAdd(run)}>Add the {selected.length} ticked</button>
        )}
        {pending.some((s) => ["pending", "confirmed", "prepping"].includes(s.order_status)) && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
            onClick={() => act({ out: true }, (d) => `${d.moved} marked out for delivery`)}>Mark out for delivery</button>
        )}
        {route && <a className="btn btn-ghost btn-sm" href={route} target="_blank" rel="noreferrer">Route in Google Maps</a>}
        <span className="spacer" />
        <button type="button" className="link-btn" disabled={busy}
          onClick={() => window.confirm("Make a new link? The courier's current link stops working.") && act({ newLink: true }, "New link made. Send it to the courier.")}>New link</button>
        <button type="button" className="link-btn danger" disabled={busy} onClick={remove}>Delete run</button>
      </div>
    </section>
  );
}

export default function RunsClient({ date, today, counts, deliveries, runs, stops, base, studio }) {
  const router = useRouter();
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [making, setMaking] = useState(false);
  const [form, setForm] = useState({ name: "", courier_name: "", courier_phone: "" });

  const toPlan = deliveries.filter((o) => !o.on_run && o.status !== "delivered");
  const groups = useMemo(() => groupByArea(toPlan), [toPlan]);
  const selected = toPlan.filter((o) => picked.has(o.id)).map((o) => o.id);
  const failedOn = new Map(stops.filter((s) => s.status === "failed").map((s) => [s.order_id, s]));
  const days = Array.from({ length: 7 }, (_, i) => addDays(date, i - 3));

  const toggle = (id) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleGroup = (g) => setPicked((p) => {
    const n = new Set(p);
    const all = g.orders.every((o) => n.has(o.id));
    for (const o of g.orders) { if (all) n.delete(o.id); else n.add(o.id); }
    return n;
  });

  async function create(e) {
    e.preventDefault();
    setBusy(true);
    const r = await call("POST", { date, order_ids: selected, ...form });
    setBusy(false);
    if (!r.ok) { toast(r.data.error || "Couldn't make the run.", "err"); return; }
    toast(`${r.data.label}: ${r.data.added} stop${r.data.added === 1 ? "" : "s"}${r.data.skipped ? `, ${r.data.skipped} already on a run` : ""}`);
    setPicked(new Set());
    setMaking(false);
    setForm({ name: "", courier_name: "", courier_phone: "" });
    router.refresh();
  }

  async function addTo(run) {
    setBusy(true);
    const r = await call("PATCH", { id: run.id, add: selected });
    setBusy(false);
    if (!r.ok) { toast(r.data.error || "Couldn't add them.", "err"); return; }
    toast(`${r.data.added} added to ${run.name}${r.data.skipped ? `, ${r.data.skipped} already on a run` : ""}`);
    setPicked(new Set());
    router.refresh();
  }

  return (
    <>
      <nav className="run-days" aria-label="Pick a day">
        <Link className="run-day-step" href={`/orders/runs?date=${addDays(date, -1)}`} aria-label="Day before">‹</Link>
        {days.map((d) => (
          <Link key={d} href={`/orders/runs?date=${d}`} className={"run-day" + (d === date ? " on" : "") + (d === today ? " today" : "")}
            aria-current={d === date ? "page" : undefined}>
            <span>{d === today ? "Today" : dayShort(d)}</span>
            <b>{counts[d] || 0}</b>
          </Link>
        ))}
        <Link className="run-day-step" href={`/orders/runs?date=${addDays(date, 1)}`} aria-label="Day after">›</Link>
      </nav>
      <h2 className="run-date-title">{dayLong(date)}</h2>

      <div className="runs-split">
        <section className="card">
          <div className="card-title">
            To plan
            <span className="spacer" />
            <span className="muted" style={{ fontSize: 12.5, fontWeight: 500 }}>{toPlan.length} deliver{toPlan.length === 1 ? "y" : "ies"}</span>
          </div>
          {toPlan.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              {deliveries.length ? "Every delivery for this day is on a run." : "No deliveries on this day."}
            </p>
          ) : (
            <>
              {groups.map((g) => (
                <div className="plan-group" key={g.area || "none"}>
                  <label className="plan-group-head">
                    <input type="checkbox" checked={g.orders.every((o) => picked.has(o.id))} onChange={() => toggleGroup(g)} />
                    <span>{g.area || "No postal code"}{g.town ? ` · ${g.town}` : ""}</span>
                    <span className="muted">{g.orders.length}</span>
                  </label>
                  {g.orders.map((o) => {
                    const w = windowOf(o).label;
                    const f = failedOn.get(o.id);
                    return (
                      <label key={o.id} className={"plan-row" + (picked.has(o.id) ? " on" : "")}>
                        <input type="checkbox" checked={picked.has(o.id)} onChange={() => toggle(o.id)} />
                        <span className="plan-row-main">
                          <span className="plan-who">{who(o)}</span>
                          <span className="muted">{street(o.address)}</span>
                          {f && <span className="plan-failed">Couldn't deliver on {runs.find((r) => r.id === f.run_id)?.name || "a run"}: {reasonLabel(f.reason)}</span>}
                        </span>
                        <span className="plan-row-side">
                          {w && <span className="plan-when">{w}</span>}
                          <StatusPill status={o.status} />
                        </span>
                      </label>
                    );
                  })}
                </div>
              ))}
              <div className="plan-foot">
                {!making ? (
                  <button type="button" className="btn" disabled={!selected.length || busy} onClick={() => setMaking(true)}>
                    {selected.length ? `New run with ${selected.length}` : "Tick deliveries for a run"}
                  </button>
                ) : (
                  <form className="run-new" onSubmit={create}>
                    <label className="field"><span>Run</span><input value={form.name} maxLength={60} placeholder={`Run ${runs.length + 1}`} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                    <label className="field"><span>Courier</span><input value={form.courier_name} maxLength={80} placeholder="Their name" onChange={(e) => setForm({ ...form, courier_name: e.target.value })} /></label>
                    <label className="field"><span>Their phone</span><input value={form.courier_phone} maxLength={40} inputMode="tel" placeholder="For texting the link" onChange={(e) => setForm({ ...form, courier_phone: e.target.value })} /></label>
                    <div className="form-foot">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMaking(false)}>Cancel</button>
                      <button type="submit" className="btn btn-sm" disabled={busy || !selected.length}>{busy ? "Making it…" : `Make the run (${selected.length})`}</button>
                    </div>
                  </form>
                )}
              </div>
            </>
          )}
        </section>

        <div className="runs-col">
          {runs.length === 0 && (
            <section className="card run-empty">
              <p>No runs for this day yet. Tick deliveries on the left, then make a run. Each run gets a private link for its courier.</p>
              <p className="muted">The courier sees each stop's name, address, phone, time and notes. Never prices or card messages.</p>
            </section>
          )}
          {runs.map((r) => (
            <RunCard key={r.id} run={r} stops={stops.filter((s) => s.run_id === r.id)} base={base} studio={studio}
              selected={selected} onAdd={addTo} busy={busy} setBusy={setBusy} />
          ))}
        </div>
      </div>
    </>
  );
}
