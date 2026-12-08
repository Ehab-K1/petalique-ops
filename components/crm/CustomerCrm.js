"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";
import { send, Field, Opt, money0 } from "./kit";
import QuickActions from "./QuickActions";
import TaskList from "./TaskList";
import Timeline from "./Timeline";
import NewDeal from "./NewDeal";
import { CUSTOMER_CATEGORIES, CATEGORY_LABEL, CHANNELS, CONSENT_TYPES, stageLabel } from "@/lib/crm-constants";
import { fmtDate, money } from "../ui";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (s) => { const m = String(s || "").match(/^(\d{2})-(\d{2})$/); return m ? `${MONTHS[Number(m[1]) - 1]} ${Number(m[2])}` : ""; };

/* Relationship & retention panel on the customer 360 page. */
export default function CustomerCrm({ customer: c, stats, orders, opps, tasks, activities, users, business, me }) {
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [deal, setDeal] = useState(false);
  const [f, setF] = useState({
    category: c.category || "", preferred_flowers: c.preferred_flowers || "", preferred_colours: c.preferred_colours || "",
    preferred_channel: c.preferred_channel || "", consent_type: c.consent_type || "none",
    birthday: c.birthday || "", anniversary: c.anniversary || "",
    occasions: Array.isArray(c.occasions) && c.occasions.length ? c.occasions : [{ label: "", date: "" }],
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    const r = await send("/api/customers", "PATCH", { id: c.id, crm_profile: true, ...f, occasions: f.occasions.filter((o) => o.label && o.date) });
    if (r.ok) { toast("Relationship profile saved"); setEdit(false); router.refresh(); }
  }

  const arrangements = [...new Set(orders.filter((o) => o.status !== "cancelled").map((o) => (o.product_types || o.items_desc || "").split(" — ")[0]).filter(Boolean))].slice(0, 8);
  const keyDates = [
    c.birthday && ["Birthday", c.birthday], c.anniversary && ["Anniversary", c.anniversary],
    ...(Array.isArray(c.occasions) ? c.occasions.map((o) => [o.label, o.date]) : []),
  ].filter(Boolean);
  const openOpps = opps.filter((o) => o.status === "open");
  const pipeline = ["wholesale", "corporate", "planner", "venue"].includes(c.type) ? "b2b" : "b2c";

  return (
    <div style={{ marginTop: 18 }}>
      <div className="detail-head" style={{ marginBottom: 10 }}>
        <div className="detail-title" style={{ fontSize: 19 }}>Relationship &amp; sales
          <span className="pill pill-gold">{CATEGORY_LABEL[c.category] || "Uncategorised"}</span>
          {c.consent_type === "unsubscribed" && <span className="pill pill-rust">Do not market</span>}
        </div>
        <div className="detail-actions">
          <button className="btn btn-sm" onClick={() => setDeal(true)}>+ New deal</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setEdit(true)}>Edit preferences &amp; dates</button>
        </div>
      </div>

      <div className="kpis">
        <div className="card kpi"><div className="kpi-label">Total lifetime value</div><div className="kpi-value">{money0(stats.ltv)}</div><div className="kpi-sub">all booked orders</div></div>
        <div className="card kpi"><div className="kpi-label">Completed orders</div><div className="kpi-value">{stats.completedCount}</div><div className="kpi-sub">{stats.bookedCount} booked in total</div></div>
        <div className="card kpi"><div className="kpi-label">Average order</div><div className="kpi-value">{money0(stats.avg)}</div></div>
        <div className="card kpi"><div className="kpi-label">First / latest purchase</div><div className="kpi-value" style={{ fontSize: 15 }}>{stats.first ? `${fmtDate(stats.first)} → ${fmtDate(stats.last)}` : "—"}</div></div>
        <div className="card kpi"><div className="kpi-label">Buys every</div><div className="kpi-value">{stats.avgGapDays ? `${stats.avgGapDays}d` : "—"}</div><div className="kpi-sub">{stats.avgGapDays ? "average gap between orders" : "needs 2+ orders"}</div></div>
        <div className="card kpi"><div className="kpi-label">Outstanding balance</div><div className="kpi-value" style={stats.outstanding > 0 ? { color: "var(--rust)" } : undefined}>{money(stats.outstanding)}</div></div>
      </div>

      <div className="profile-grid">
        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <QuickActions ctx={{ customer_id: c.id }} users={users} business={business} me={me} pipeline={pipeline}
              person={{ name: c.name, email: c.email, company: c.company, consent: c.consent_type }}
              quoteHref={`/invoices?new=quote&customer=${c.id}${openOpps[0] ? `&opportunity=${openOpps[0].id}` : ""}`} />
          </div>
          <div className="card">
            <div className="card-title">Sales opportunities</div>
            {opps.length === 0 && <div className="muted">No deals yet. Repeat business starts with “+ New deal”.</div>}
            {opps.map((o) => (
              <Link key={o.id} href={`/crm/opportunities/${o.id}`} className="row row-link" style={{ display: "flex" }}>
                <div className="row-main"><div className="row-title">{o.title} · {money0(o.value)}</div>
                  <div className="row-sub">{o.pipeline.toUpperCase()} · {o.owner_name || "unassigned"}{o.next_action && o.status === "open" ? ` · next: ${o.next_action}` : ""}</div></div>
                <span className={"pill " + (o.status === "won" ? "pill-green" : o.status === "lost" ? "pill-gray" : "pill-gold")}>{stageLabel(o.pipeline, o.stage)}</span>
              </Link>
            ))}
          </div>
          <div className="card"><div className="card-title">Follow-ups</div><TaskList tasks={tasks} users={users} empty="Nothing scheduled." /></div>
          <div className="card"><div className="card-title">Sales conversations</div><Timeline activities={activities} empty="No calls, messages or notes logged yet." /></div>
        </div>
        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <div className="card-title">Preferences</div>
            <dl className="kv">
              <dt>Flowers</dt><dd>{c.preferred_flowers || "—"}</dd>
              <dt>Colours</dt><dd>{c.preferred_colours || "—"}</dd>
              <dt>Reach them by</dt><dd>{CHANNELS.find(([k]) => k === c.preferred_channel)?.[1] || "—"}</dd>
              <dt>Marketing consent</dt><dd>{CONSENT_TYPES.find(([k]) => k === c.consent_type)?.[1] || "None recorded"}{c.consent_date ? ` · ${fmtDate(c.consent_date)}` : ""}</dd>
            </dl>
          </div>
          <div className="card">
            <div className="card-title">Upcoming occasions</div>
            {keyDates.length === 0 ? <div className="muted">Add a birthday, anniversary or yearly event — reminders are created automatically ahead of each one.</div> : (
              <dl className="kv">{keyDates.map(([l, d], i) => <Fragment key={i}><dt>{l}</dt><dd>{md(d)}</dd></Fragment>)}</dl>
            )}
          </div>
          <div className="card">
            <div className="card-title">Past arrangements</div>
            {arrangements.length === 0 ? <div className="muted">No orders yet.</div> : arrangements.map((a) => <div key={a} className="row-sub" style={{ padding: "3px 0", color: "var(--ink)" }}>{a}</div>)}
          </div>
        </div>
      </div>

      {deal && <NewDeal pipeline={pipeline} users={users} links={{ customer_id: c.id }} defaultTitle={c.company || c.name} onClose={() => setDeal(false)} />}
      {edit && (
        <Modal title={`Relationship profile — ${c.name}`} onClose={() => setEdit(false)}>
          <form className="stack" onSubmit={save}>
            <div className="form-grid-2">
              <Field label="Customer category" hint="Leave on Automatic to let order history decide (new → returning → VIP)">
                <select value={f.category} onChange={set("category")}><option value="">Automatic</option><Opt pairs={CUSTOMER_CATEGORIES} /></select>
              </Field>
              <Field label="Preferred channel"><select value={f.preferred_channel} onChange={set("preferred_channel")}><Opt blank="—" pairs={CHANNELS} /></select></Field>
              <Field label="Preferred flowers"><input value={f.preferred_flowers} onChange={set("preferred_flowers")} placeholder="peonies, garden roses" /></Field>
              <Field label="Preferred colours"><input value={f.preferred_colours} onChange={set("preferred_colours")} placeholder="whites, blush" /></Field>
              <Field label="Marketing consent (CASL)"><select value={f.consent_type} onChange={set("consent_type")}><Opt pairs={CONSENT_TYPES} /></select></Field>
            </div>
            <div className="form-section">Key dates (month-day, e.g. 05-14)</div>
            <div className="form-grid-2">
              <Field label="Birthday"><input value={f.birthday} onChange={set("birthday")} placeholder="MM-DD" pattern="\d{1,2}-\d{1,2}" /></Field>
              <Field label="Anniversary"><input value={f.anniversary} onChange={set("anniversary")} placeholder="MM-DD" pattern="\d{1,2}-\d{1,2}" /></Field>
            </div>
            {f.occasions.map((o, i) => (
              <div className="form-grid-2" key={i}>
                <Field label="Other yearly occasion"><input value={o.label} onChange={(e) => { const x = [...f.occasions]; x[i] = { ...o, label: e.target.value }; setF({ ...f, occasions: x }); }} placeholder="e.g. Wife's birthday, office anniversary" /></Field>
                <Field label="Date"><input value={o.date} onChange={(e) => { const x = [...f.occasions]; x[i] = { ...o, date: e.target.value }; setF({ ...f, occasions: x }); }} placeholder="MM-DD" /></Field>
              </div>
            ))}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, occasions: [...f.occasions, { label: "", date: "" }] })}>+ Another date</button>
            <button className="btn">Save</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
