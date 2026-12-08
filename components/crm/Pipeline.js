"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal, Segmented, toast } from "../client";
import { send, newKey, Opt, Field, PRIO_LABEL, fmtWhen, dateLabel, localToday, money0, MoreFilters, Who } from "./kit";
import LogActivity from "./LogActivity";
import { STAGES, INDUSTRIES, OCCASIONS, LEAD_SOURCES, PRIORITIES } from "@/lib/crm-constants";
import { fmtDate } from "../ui";

const LOST_REASONS = [
  "Price / budget", "Went with another florist", "Date unavailable / capacity", "No response",
  "Event cancelled or postponed", "Not a fit (volume / style)", "Using existing supplier", "Other",
];

export default function Pipeline({ pipeline, opps, users, probabilities, me, canReassign }) {
  const router = useRouter();
  const stages = STAGES[pipeline];
  const isB2B = pipeline === "b2b";
  const today = localToday();
  const [layout, setLayout] = useState("board");
  const [q, setQ] = useState("");
  const [owner, setOwner] = useState("");
  const [seg, setSeg] = useState(""); // industry (b2b) or occasion (b2c)
  const [source, setSource] = useState("");
  const [prio, setPrio] = useState("");
  const [when, setWhen] = useState("");
  const [minVal, setMinVal] = useState("");
  const [stageF, setStageF] = useState("");
  const [showClosed, setShowClosed] = useState(true);
  const [local, setLocal] = useState({}); // optimistic stage moves
  const [dragId, setDragId] = useState(null);
  const [dropCol, setDropCol] = useState(null);
  const [menu, setMenu] = useState(null);
  const [lost, setLost] = useState(null);
  const [win, setWin] = useState(null);
  const [logFor, setLogFor] = useState(null);

  useEffect(() => { setLocal({}); }, [opps]); // server truth arrived
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("owner") === "me") setOwner(String(me.id));
    if (p.get("layout") === "table") setLayout("table");
  }, [me.id]);

  const rows = useMemo(() => opps.map((o) => (local[o.id] ? { ...o, stage: local[o.id] } : o)), [opps, local]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((o) => {
      if (owner === "none" ? o.owner_id : owner && String(o.owner_id) !== owner) return false;
      if (seg && (isB2B ? o.industry : o.occasion) !== seg) return false;
      if (source && o.lead_source !== source) return false;
      if (prio && o.priority !== prio) return false;
      if (stageF && o.stage !== stageF) return false;
      if (minVal && Number(o.value) < Number(minVal)) return false;
      if (!showClosed && ["closed_won", "closed_lost"].includes(o.stage)) return false;
      const nf = o.next_follow_up ? String(o.next_follow_up).slice(0, 10) : "";
      if (when === "overdue" && !(nf && nf < today)) return false;
      if (when === "today" && nf !== today) return false;
      if (when === "week" && !(nf && nf >= today && nf <= addDays(today, 7))) return false;
      if (when === "none" && (o.open_tasks > 0 || ["closed_won", "closed_lost"].includes(o.stage))) return false;
      if (s && ![o.title, o.account_name, o.contact_name, o.customer_name, o.product_requested, o.next_action, o.contact_phone, o.contact_email]
        .filter(Boolean).some((v) => String(v).toLowerCase().includes(s))) return false;
      return true;
    });
  }, [rows, q, owner, seg, source, prio, stageF, minVal, when, showClosed, today, isB2B]);

  async function move(o, stage, extra = {}) {
    if (o.stage === stage) return;
    if (stage === "closed_lost" && !extra.lost_reason) { setLost({ o, reason: LOST_REASONS[0], note: "" }); return; }
    if (stage === "closed_won" && extra.convert_on_win === undefined && !o.order_id) { setWin({ o, invoice: false }); return; }
    setLocal((l) => ({ ...l, [o.id]: stage }));
    const r = await send("/api/crm/opportunities", "PATCH", { id: o.id, stage, idempotency_key: newKey(), ...extra });
    if (!r.ok) { setLocal((l) => { const n = { ...l }; delete n[o.id]; return n; }); return; }
    if (r.data.orderId) toast(r.data.created ? `Won — order #${r.data.orderId} created${r.data.invoiceNumber ? ` with ${r.data.invoiceNumber}` : ""}` : `Won — linked to order #${r.data.orderId}`);
    else toast(`Moved to ${stages.find((s) => s.key === stage)?.label}`);
    router.refresh();
  }

  function onDrop(stage) {
    const o = rows.find((x) => x.id === dragId);
    setDragId(null); setDropCol(null);
    if (o) move(o, stage);
  }

  const prob = (o) => Number(probabilities?.[o.stage] ?? 0) / 100;
  const visibleStages = showClosed ? stages : stages.filter((s) => !["closed_won", "closed_lost"].includes(s.key));
  const openRows = filtered.filter((o) => !["closed_won", "closed_lost", "nurture"].includes(o.stage));
  const totals = {
    count: openRows.length,
    value: openRows.reduce((s, o) => s + Number(o.value || 0), 0),
    weighted: openRows.reduce((s, o) => s + Number(o.value || 0) * prob(o), 0),
    monthly: openRows.reduce((s, o) => s + Number(o.monthly_value || 0), 0),
  };

  function dealSub(o) {
    return isB2B
      ? [o.contact_name ? `${o.contact_name}${o.contact_title ? `, ${o.contact_title}` : ""}` : "No decision-maker yet", o.industry].filter(Boolean).join(" · ")
      : [o.occasion, o.product_requested].filter(Boolean).join(" · ") || "Requirements not captured yet";
  }

  function card(o) {
    const nf = o.next_follow_up ? String(o.next_follow_up).slice(0, 10) : "";
    const closed = ["closed_won", "closed_lost"].includes(o.stage);
    const overdue = nf && nf < today && !closed;
    const noStep = !closed && o.stage !== "nurture" && !o.open_tasks;
    return (
      <div key={o.id}
        className={"deal" + (dragId === o.id ? " dragging" : "")}
        draggable
        onDragStart={(e) => { setDragId(o.id); e.dataTransfer.effectAllowed = "move"; }}
        onDragEnd={() => { setDragId(null); setDropCol(null); }}>
        <div className="deal-top">
          <span className={"prio prio-" + o.priority} title={`${PRIO_LABEL[o.priority]} priority`} />
          <div className="deal-title">
            <Link href={`/crm/opportunities/${o.id}`}>{isB2B ? (o.account_name || o.title) : (o.contact_name || o.customer_name || o.title)}</Link>
          </div>
          <button className="deal-menu-btn" aria-label={`Actions for ${o.title}`} aria-haspopup="menu"
            onClick={() => setMenu(menu === o.id ? null : o.id)}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
          </button>
        </div>
        {menu === o.id && (
          <>
            <div className="menu-overlay" onMouseDown={() => setMenu(null)} />
            <div className="menu-panel deal-menu" role="menu" onKeyDown={(e) => { if (e.key === "Escape") setMenu(null); }}
              ref={(el) => el?.querySelector("a,button")?.focus()}>
              <Link className="menu-item" role="menuitem" href={`/crm/opportunities/${o.id}`}>Open deal</Link>
              <button className="menu-item" role="menuitem" onClick={() => { setMenu(null); setLogFor(o); }}>Log activity</button>
              <div className="bell-head" style={{ padding: "6px 10px 2px" }}>Move to</div>
              {stages.filter((s) => s.key !== o.stage).map((s) => (
                <button key={s.key} className="menu-item" role="menuitem" onClick={() => { setMenu(null); move(o, s.key); }}>{s.label}</button>
              ))}
            </div>
          </>
        )}
        <div className="deal-sub" title={dealSub(o)}>{dealSub(o)}</div>
        <div className="deal-money">
          <strong>{money0(o.value)}</strong>
          {Number(o.value) === 0 && !closed && <span className="add-value">add value</span>}
          {isB2B && Number(o.monthly_value) > 0 && <span className="muted" style={{ fontSize: 12 }}>{money0(o.monthly_value)}/mo</span>}
          {!isB2B && o.required_date && <span className="muted" style={{ fontSize: 12 }}>for {fmtDate(o.required_date)}</span>}
          <Who name={o.owner_name} me={o.owner_id === me.id} />
        </div>
        {!closed && (
          <div className={"deal-next" + (overdue ? " overdue" : noStep ? " none" : "")}
            title={noStep ? "No next step scheduled" : [nf ? dateLabel(nf, today) : "", o.next_action].filter(Boolean).join(" · ")}>
            {noStep ? <strong>No next step yet</strong> : <>
              <strong>{nf ? dateLabel(nf, today) : "—"}</strong>{o.next_action ? ` · ${o.next_action}` : ""}
            </>}
          </div>
        )}
        <div className="deal-foot">
          <span className="touch">{o.last_contact_at ? `Last touch ${fmtWhen(o.last_contact_at)}` : "Not contacted yet"}{!isB2B && o.lead_source ? ` · ${o.lead_source}` : ""}</span>
          {o.status === "won" && <span className="pill pill-green">Won</span>}
          {o.status === "lost" && <span className="pill pill-gray">Lost{o.lost_reason ? ` · ${o.lost_reason}` : ""}</span>}
          {o.cadence_status === "active" && <span className="pill pill-gold" title="An outreach cadence is running">Cadence</span>}
          {o.cadence_status === "paused" && <span className="pill pill-gray">Paused</span>}
          {o.order_id && <Link href={`/orders/${o.order_id}`} className="pill pill-green">Order #{o.order_id}</Link>}
          {o.consent_type === "unsubscribed" && <span className="pill pill-rust">Opted out</span>}
        </div>
      </div>
    );
  }

  const board = (
    <div className="pipe">
      {visibleStages.map((s) => {
        const cards = filtered.filter((o) => o.stage === s.key);
        const val = cards.reduce((t, o) => t + Number(o.value || 0), 0);
        return (
          <section key={s.key} aria-label={s.label}
            className={"pipe-col" + (dropCol === s.key ? " drop" : "") + (s.key === "closed_won" ? " closed-won" : s.key === "closed_lost" ? " closed-lost" : "")}
            onDragOver={(e) => { e.preventDefault(); setDropCol(s.key); }}
            onDragLeave={() => setDropCol((c) => (c === s.key ? null : c))}
            onDrop={() => onDrop(s.key)}>
            <div className="pipe-head">
              <div className="pipe-head-top">{s.label}<span className="board-count">{cards.length}</span></div>
              <div className="pipe-head-sum">{money0(val)} · {Number(probabilities?.[s.key] ?? s.prob)}% likely</div>
            </div>
            {cards.length === 0 && <div className="board-empty">No deals here</div>}
            {cards.map(card)}
          </section>
        );
      })}
    </div>
  );

  const table = (
    <div className="card" style={{ padding: 0 }}>
      <div className="table-wrap">
        <table className="dtable">
          <thead><tr>
            <th>{isB2B ? "Company" : "Customer"}</th>
            <th>{isB2B ? "Decision-maker" : "Occasion"}</th>
            <th>Stage</th>
            <th className="num">Value</th>
            {isB2B && <th className="num">Monthly</th>}
            <th>Owner</th><th>Last contact</th><th>Next follow-up</th><th>Next action</th><th>Priority</th>
          </tr></thead>
          <tbody>
            {filtered.map((o) => (
              <tr key={o.id}>
                <td><Link className="rowlink" href={`/crm/opportunities/${o.id}`}>{isB2B ? (o.account_name || o.title) : (o.contact_name || o.title)}</Link>
                  <div className="sub">{isB2B ? o.industry : o.product_requested}</div></td>
                <td>{isB2B ? [o.contact_name, o.contact_title].filter(Boolean).join(", ") : o.occasion}
                  {!isB2B && o.required_date && <div className="sub">needed {fmtDate(o.required_date)}</div>}</td>
                <td>
                  <select className="inline-select" value={o.stage} onChange={(e) => move(o, e.target.value)} aria-label="Stage">
                    <Opt pairs={stages.map((s) => [s.key, s.label])} />
                  </select>
                </td>
                <td className="num">{money0(o.value)}</td>
                {isB2B && <td className="num">{o.monthly_value ? money0(o.monthly_value) : "—"}</td>}
                <td>{o.owner_name || "—"}</td>
                <td>{o.last_contact_at ? fmtWhen(o.last_contact_at) : "Never"}</td>
                <td style={o.next_follow_up && String(o.next_follow_up).slice(0, 10) < today ? { color: "var(--rust)", fontWeight: 600 } : undefined}>
                  {o.next_follow_up ? dateLabel(o.next_follow_up, today) : "—"}</td>
                <td>{o.next_action || "—"}</td>
                <td><span className={"prio prio-" + o.priority} /> {PRIO_LABEL[o.priority]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && <div className="empty">No deals match these filters.</div>}
      </div>
    </div>
  );

  return (
    <>
      <div className="kpis">
        <div className="card kpi"><div className="kpi-label">Open deals</div><div className="kpi-value">{totals.count}</div></div>
        <div className="card kpi"><div className="kpi-label">Open pipeline value</div><div className="kpi-value">{money0(totals.value)}</div></div>
        <div className="card kpi"><div className="kpi-label">Weighted (by stage probability)</div><div className="kpi-value">{money0(totals.weighted)}</div></div>
        {isB2B
          ? <div className="card kpi"><div className="kpi-label">Est. monthly contract value</div><div className="kpi-value">{money0(totals.monthly)}</div></div>
          : <div className="card kpi"><div className="kpi-label">Needed in the next 14 days</div><div className="kpi-value">{openRows.filter((o) => o.required_date && String(o.required_date).slice(0, 10) <= addDays(today, 14)).length}</div></div>}
      </div>

      <div className="filters">
        <div className="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
          <input placeholder={isB2B ? "Search company, contact, next action…" : "Search customer, arrangement, phone…"} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search deals" />
        </div>
        <Segmented options={[["board", "Board"], ["table", "Table"]]} value={layout} onChange={setLayout} />
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
          <option value="">All owners</option><option value={String(me.id)}>Mine</option><option value="none">Unassigned</option>
          <Opt pairs={users.filter((u) => u.id !== me.id).map((u) => [String(u.id), u.name])} />
        </select>
        <MoreFilters count={[seg, source, prio, when, minVal, layout === "table" ? stageF : ""].filter(Boolean).length}
          onClear={() => { setSeg(""); setSource(""); setPrio(""); setWhen(""); setMinVal(""); setStageF(""); }}>
          <select value={when} onChange={(e) => setWhen(e.target.value)} aria-label="Follow-up date">
            <option value="">Any follow-up date</option><option value="overdue">Follow-up overdue</option>
            <option value="today">Follow-up today</option><option value="week">Next 7 days</option><option value="none">No next step</option>
          </select>
          <select value={seg} onChange={(e) => setSeg(e.target.value)} aria-label={isB2B ? "Industry" : "Occasion"}>
            <option value="">{isB2B ? "All industries" : "All occasions"}</option>
            <Opt pairs={isB2B ? INDUSTRIES : OCCASIONS} />
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Lead source">
            <option value="">All sources</option><Opt pairs={LEAD_SOURCES} />
          </select>
          <select value={prio} onChange={(e) => setPrio(e.target.value)} aria-label="Priority">
            <option value="">Any priority</option><Opt pairs={PRIORITIES} />
          </select>
          {layout === "table" && (
            <select value={stageF} onChange={(e) => setStageF(e.target.value)} aria-label="Stage filter">
              <option value="">All stages</option><Opt pairs={stages.map((s) => [s.key, s.label])} />
            </select>
          )}
          <input type="number" min="0" placeholder="Min value $" value={minVal} onChange={(e) => setMinVal(e.target.value)} style={{ width: 120 }} aria-label="Minimum value" />
        </MoreFilters>
        <label className="switch-row">
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
          Show closed (90 days)
        </label>
      </div>

      {layout === "board" ? board : table}

      {lost && (
        <Modal title={`Mark “${lost.o.title}” as lost`} onClose={() => setLost(null)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); const r = lost.reason === "Other" && lost.note ? lost.note : lost.reason; setLost(null); move(lost.o, "closed_lost", { lost_reason: r }); }}>
            <Field label="Why was it lost?">
              <select value={lost.reason} onChange={(e) => setLost({ ...lost, reason: e.target.value })}><Opt pairs={LOST_REASONS} /></select>
            </Field>
            {lost.reason === "Other" && <Field label="Reason"><input value={lost.note} onChange={(e) => setLost({ ...lost, note: e.target.value })} required /></Field>}
            <div className="muted">Open follow-ups and any running cadence on this deal will be cancelled.</div>
            <button className="btn">Mark lost</button>
          </form>
        </Modal>
      )}
      {win && (
        <Modal title={`Mark “${win.o.title}” as won`} onClose={() => setWin(null)}>
          <div className="stack">
            <p className="muted">Winning books the work. Choose what to create — it only ever happens once per deal, even if you click twice.</p>
            <label className="check-row"><input type="checkbox" checked={win.invoice} onChange={(e) => setWin({ ...win, invoice: e.target.checked })} />
              <span>Also create the invoice (copies the accepted quote if there is one)</span></label>
            <button className="btn" onClick={() => { const w = win; setWin(null); move(w.o, "closed_won", { convert_on_win: true, create_invoice: w.invoice }); }}>
              Create order{win.invoice ? " + invoice" : ""} and mark won
            </button>
            <button className="btn btn-ghost" onClick={() => { const w = win; setWin(null); move(w.o, "closed_won", { convert_on_win: false }); }}>
              Just mark won — the order comes later (contract / recurring POs)
            </button>
          </div>
        </Modal>
      )}
      {logFor && (
        <LogActivity context={{ opportunity_id: logFor.id, label: logFor.title }} onClose={() => setLogFor(null)} />
      )}
    </>
  );
}

function addDays(iso, n) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
