"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal, toast, toastUndo } from "../client";
import { send, newKey, Opt, Field, PRIO_LABEL, fmtWhen, money0 } from "./kit";
import QuickActions from "./QuickActions";
import Timeline from "./Timeline";
import TaskList from "./TaskList";
import { STAGES, stageIndex, stageLabel, PRIORITIES, LEAD_SOURCES, OCCASIONS } from "@/lib/crm-constants";
import { fmtDate, money, StatusPill } from "../ui";

const LOST_REASONS = [
  "Price / budget", "Went with another florist", "Date unavailable / capacity", "No response",
  "Event cancelled or postponed", "Not a fit (volume / style)", "Using existing supplier", "Other",
];

export default function OpportunityDetail(props) {
  const { opp, contact, account, customer, contacts, tasks, activities, audit, history, enrollment, enrolledTasks,
    templates, docs, order, calcs, users, business, me, probability, canReassign } = props;
  const router = useRouter();
  const stages = STAGES[opp.pipeline];
  const isB2B = opp.pipeline === "b2b";
  const [editing, setEditing] = useState(false);
  const [lost, setLost] = useState(null);
  const [win, setWin] = useState(null);
  const [tpl, setTpl] = useState(templates[0]?.id || "");
  const [busy, setBusy] = useState(false);
  const curIdx = stageIndex(opp.pipeline, opp.stage);
  const closed = ["closed_won", "closed_lost"].includes(opp.stage);

  async function patch(body, msg) {
    setBusy(true);
    const r = await send("/api/crm/opportunities", "PATCH", { id: opp.id, ...body });
    setBusy(false);
    if (r.ok) { if (msg) toast(typeof msg === "function" ? msg(r.data) : msg); router.refresh(); }
    return r;
  }
  function goStage(key, extra = {}) {
    if (key === opp.stage) return;
    if (key === "closed_lost" && !extra.lost_reason) return setLost({ reason: LOST_REASONS[0], note: "" });
    if (key === "closed_won" && !opp.order_id && extra.convert_on_win === undefined) return setWin({ invoice: false });
    patch({ stage: key, idempotency_key: newKey(), ...extra }, (d) => d.orderId
      ? (d.created ? `Won — order #${d.orderId} created${d.invoiceNumber ? ` + ${d.invoiceNumber}` : ""}` : `Won — order #${d.orderId}`)
      : `Moved to ${stageLabel(opp.pipeline, key)}`);
  }
  async function convert(createInvoice, markWon = true) {
    await patch({ convert: true, create_invoice: createInvoice, mark_won: markWon, idempotency_key: newKey() },
      (d) => d.created ? `Order #${d.orderId} created${d.invoiceNumber ? ` with ${d.invoiceNumber}` : ""}` : `Linked to order #${d.orderId}${d.invoiceNumber ? ` · ${d.invoiceNumber}` : ""}`);
  }
  async function remove() {
    const r = await send("/api/crm/opportunities", "DELETE", { id: opp.id });
    if (r.ok) {
      toastUndo("Deal moved to trash", async () => { await send("/api/crm/opportunities", "PATCH", { id: opp.id, restore: true }); router.refresh(); });
      router.push(`/crm/${opp.pipeline}`);
    }
  }

  const who = isB2B ? account?.name : (contact?.name || customer?.name);
  const quotes = docs.filter((d) => d.kind === "quote");
  const invoices = docs.filter((d) => d.kind === "invoice");
  const acceptedQuote = quotes.find((q) => q.status === "accepted") || quotes[0];
  const steps = enrollment?.steps || [];

  return (
    <>
      <div className="crumbs">
        <Link href={`/crm/${opp.pipeline}`}>{isB2B ? "B2B pipeline" : "B2C pipeline"}</Link><span>›</span><span>{opp.title}</span>
      </div>
      <div className="detail-head">
        <div>
          <div className="detail-title">
            {opp.title}
            <span className={"pill " + (opp.status === "won" ? "pill-green" : opp.status === "lost" ? "pill-gray" : "pill-gold")}>{stageLabel(opp.pipeline, opp.stage)}</span>
            <span className={"prio prio-" + opp.priority} title={PRIO_LABEL[opp.priority]} style={{ marginTop: 0 }} />
          </div>
          <div className="detail-sub">
            {money(opp.value)}{isB2B && opp.monthly_value ? ` · ${money0(opp.monthly_value)}/month` : ""}
            {" · "}{probability}% likely · weighted {money0(Number(opp.value) * probability / 100)}
            {" · "}owner {opp.owner_name || "unassigned"}
          </div>
        </div>
        <div className="detail-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit</button>
          {!opp.order_id && !closed && <button className="btn btn-sm" disabled={busy} onClick={() => setWin({ invoice: false })}>Mark won</button>}
          {opp.order_id && <Link className="btn btn-ghost btn-sm" href={`/orders/${opp.order_id}`}>Open order {opp.order_id}</Link>}
          {!closed && <button className="btn btn-ghost btn-sm" onClick={() => setLost({ reason: LOST_REASONS[0], note: "" })}>Mark lost</button>}
          <button className="btn-danger btn" onClick={remove}>Delete</button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="stepper" role="list" aria-label="Sales stage">
          {stages.filter((s) => s.key !== "nurture" && !(s.key === "closed_lost" && opp.stage !== "closed_lost") && !(s.key === "closed_won" && opp.stage === "closed_lost")).map((s, i) => {
            const idx = stageIndex(opp.pipeline, s.key);
            const cls = s.key === opp.stage ? "current" : idx < curIdx && opp.stage !== "nurture" ? "done" : "";
            return (
              <button key={s.key} role="listitem" className={"step " + cls} onClick={() => goStage(s.key)} aria-current={s.key === opp.stage ? "step" : undefined} title={`Move to ${s.label}`}>
                <span className="step-dot">{cls === "done" ? "✓" : i + 1}</span>
                <span className="step-label">{s.label}</span>
              </button>
            );
          })}
        </div>
        <div className="quick-actions" style={{ marginTop: 10, justifyContent: "space-between" }}>
          <span className="muted">
            {opp.stage === "nurture" ? "In Nurture — " : ""}In this stage since {fmtWhen(opp.stage_changed_at)}
            {opp.lost_reason && opp.status === "lost" ? ` · Lost: ${opp.lost_reason}` : ""}
          </span>
          {opp.stage !== "nurture" && <button className="btn btn-ghost btn-sm" onClick={() => goStage("nurture")}>Move to Nurture</button>}
        </div>
      </div>

      <div className="profile-grid">
        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <QuickActions
              ctx={{ opportunity_id: opp.id }}
              person={{ name: contact?.name || who, email: contact?.email, company: account?.name, occasion: opp.occasion || contact?.occasion, date: opp.required_date ? fmtDate(opp.required_date) : "", consent: contact?.consent_type }}
              users={users} business={business} me={me} pipeline={opp.pipeline}
              quoteHref={`/invoices?new=quote&opportunity=${opp.id}`}
              calcHref={`/crm/pricing?opportunity=${opp.id}`} />
          </div>

          <div className="card">
            <div className="card-title">Next steps <span className="spacer" /><span className="muted">{tasks.length} open</span></div>
            {tasks.length === 0 && !closed && <div className="calc-warning">This deal has no next step. Log an activity with a follow-up date, or add a task.</div>}
            <TaskList tasks={tasks} users={users} />
          </div>

          <div className="card">
            <div className="card-title">Outreach cadence</div>
            {enrollment && ["active", "paused"].includes(enrollment.status) ? (
              <>
                <div className="quick-actions" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                  <span><strong>{enrollment.template_name}</strong> · <span className={"pill " + (enrollment.status === "active" ? "pill-green" : "pill-gray")}>{enrollment.status}</span>
                    {enrollment.reason ? <span className="muted"> — {enrollment.reason}</span> : null}</span>
                  <span className="quick-actions">
                    {enrollment.status === "active"
                      ? <button className="btn btn-ghost btn-sm" onClick={() => patch({ cadence: "pause" }, "Cadence paused")}>Pause</button>
                      : <button className="btn btn-ghost btn-sm" onClick={() => patch({ cadence: "resume" }, "Cadence resumed — remaining steps rescheduled")}>Resume</button>}
                    <button className="btn btn-ghost btn-sm" onClick={() => patch({ cadence: "cancel" }, "Cadence cancelled")}>Cancel</button>
                  </span>
                </div>
                <div className="timeline">
                  {steps.map((s, i) => {
                    const t = enrolledTasks.find((x) => x.step_index === i);
                    return (
                      <div className="tl-item" key={i}>
                        <div className="tl-text"><strong>Day {s.day}</strong> · {s.title}</div>
                        <div className="tl-time">{t ? `${t.status === "done" ? "Done" : t.status === "open" ? "Due" : t.status === "paused" ? "Paused —" : "Skipped —"} ${fmtDate(t.due_date)}` : "—"}</div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : closed ? (
              <div className="muted">Closed deals don't run cadences.</div>
            ) : (
              <div className="inline-form">
                <select value={tpl} onChange={(e) => setTpl(e.target.value)} aria-label="Cadence template">
                  <Opt pairs={templates.map((t) => [t.id, `${t.name} (${(t.steps || []).length} steps)`])} />
                </select>
                <button className="btn btn-sm" style={{ flex: "0 0 auto" }} disabled={!tpl || busy}
                  onClick={() => patch({ cadence: "start", template_id: tpl }, "Cadence started — every step is now a task")}>Start cadence</button>
                {enrollment && <div className="muted" style={{ flexBasis: "100%" }}>Last cadence: {enrollment.template_name} — {enrollment.status}{enrollment.reason ? ` (${enrollment.reason})` : ""}</div>}
                {contact?.consent_type === "unsubscribed" && <div className="calc-warning calc-danger" style={{ flexBasis: "100%" }}>Opted out — cadences are blocked for this contact.</div>}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-title">Activity timeline</div>
            <Timeline activities={activities} audit={audit} />
          </div>
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <div className="card-title">{isB2B ? "Account" : "Customer"}</div>
            <dl className="kv">
              {isB2B && <><dt>Company</dt><dd>{account ? <Link className="link-green" href={`/crm/accounts/${account.id}`}>{account.name}</Link> : "—"}</dd></>}
              {isB2B && <><dt>Industry</dt><dd>{account?.industry || "—"}</dd></>}
              <dt>{isB2B ? "Decision-maker" : "Person"}</dt>
              <dd>{contact ? <Link className="link-green" href={`/crm/contacts/${contact.id}`}>{contact.name}</Link> : "—"}{contact?.title ? `, ${contact.title}` : ""}</dd>
              <dt>Phone</dt><dd>{contact?.phone ? <a href={`tel:${contact.phone}`}>{contact.phone}</a> : account?.phone || "—"}</dd>
              <dt>Email</dt><dd>{contact?.email || account?.email || "—"}</dd>
              <dt>Customer record</dt><dd>{customer ? <Link className="link-green" href={`/customers/${customer.id}`}>{customer.name}</Link> : <span className="muted">created when won</span>}</dd>
              {isB2B && contacts.length > 1 && <><dt>Also at {account?.name}</dt><dd>{contacts.filter((c) => c.id !== contact?.id).map((c) => c.name).join(", ")}</dd></>}
            </dl>
          </div>

          <div className="card">
            <div className="card-title">Deal details</div>
            <dl className="kv">
              <dt>Value</dt><dd>{money(opp.value)}</dd>
              {isB2B && <><dt>Monthly value</dt><dd>{opp.monthly_value ? money(opp.monthly_value) : "—"}</dd></>}
              {!isB2B && <><dt>Occasion</dt><dd>{opp.occasion || "—"}</dd></>}
              <dt>{isB2B ? "Products" : "Requested"}</dt><dd>{opp.product_requested || "—"}</dd>
              <dt>Required date</dt><dd>{opp.required_date ? fmtDate(opp.required_date) : "—"}</dd>
              <dt>Expected close</dt><dd>{opp.expected_close ? fmtDate(opp.expected_close) : "—"}</dd>
              <dt>Priority</dt><dd>{PRIO_LABEL[opp.priority]}</dd>
              <dt>Lead source</dt><dd>{opp.lead_source || "—"}</dd>
              <dt>Last contact</dt><dd>{opp.last_contact_at ? fmtWhen(opp.last_contact_at) : "Never"}</dd>
              <dt>Created</dt><dd>{fmtWhen(opp.created_at)}</dd>
            </dl>
            {opp.notes && <p style={{ marginTop: 10, whiteSpace: "pre-wrap", fontSize: 13 }}>{opp.notes}</p>}
          </div>

          <div className="card">
            <div className="card-title">Quotes, order &amp; billing</div>
            {quotes.length === 0 && invoices.length === 0 && !order && <div className="muted" style={{ marginBottom: 8 }}>No quote yet.</div>}
            {quotes.map((q) => (
              <div className="row" key={q.id} style={{ padding: "6px 0" }}>
                <div className="row-main"><div className="row-title"><Link className="link-green" href={`/invoices?open=${q.id}`}>{q.number}</Link> · {money(q.total)}</div>
                  <div className="row-sub">Quote · {q.status}{q.due_date ? ` · valid until ${fmtDate(q.due_date)}` : ""}</div></div>
                <a className="btn btn-ghost btn-sm" href={`/i/${q.token}`} target="_blank" rel="noreferrer">View</a>
              </div>
            ))}
            {order && (
              <div className="row" style={{ padding: "6px 0" }}>
                <div className="row-main"><div className="row-title"><Link className="link-green" href={`/orders/${order.id}`}>Order #{order.id}</Link> · {money(order.total)}</div>
                  <div className="row-sub">{fmtDate(order.delivery_date)} · payment {order.payment_status}</div></div>
                <StatusPill status={order.status} />
              </div>
            )}
            {invoices.map((q) => (
              <div className="row" key={q.id} style={{ padding: "6px 0" }}>
                <div className="row-main"><div className="row-title"><Link className="link-green" href={`/invoices?open=${q.id}`}>{q.number}</Link> · {money(q.total)}</div>
                  <div className="row-sub">Invoice · {q.status} · paid {money(q.paid)}</div></div>
              </div>
            ))}
            <div className="quick-actions" style={{ marginTop: 10 }}>
              {!opp.order_id && <button className="btn btn-sm" disabled={busy} onClick={() => convert(false)}>{acceptedQuote ? `Convert ${acceptedQuote.number} to order` : "Create order"}</button>}
              {!invoices.length && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => convert(true, !opp.order_id)}>{opp.order_id ? "Create invoice" : "Create order + invoice"}</button>}
            </div>
            <div className="field-hint">Pipeline value is a projection. Money only counts once it is an order, an invoice and a payment.</div>
          </div>

          {calcs.length > 0 && (
            <div className="card">
              <div className="card-title">Profit checks</div>
              {calcs.map((c) => (
                <div className="row" key={c.id} style={{ padding: "6px 0" }}>
                  <div className="row-main"><div className="row-title">{c.label || "Estimate"}</div>
                    <div className="row-sub">Revenue {money(c.results?.revenue)} · gross profit {money(c.results?.grossProfit)} · {Number(c.results?.marginPct || 0).toFixed(1)}% est. margin</div></div>
                </div>
              ))}
            </div>
          )}

          <div className="card">
            <div className="card-title">Stage history</div>
            <div className="timeline">
              {history.map((h) => (
                <div className="tl-item" key={h.id}>
                  <div className="tl-text">{h.from_stage ? <>{stageLabel(opp.pipeline, h.from_stage)} → <strong>{stageLabel(opp.pipeline, h.to_stage)}</strong></> : <>Created in <strong>{stageLabel(opp.pipeline, h.to_stage)}</strong></>}</div>
                  <div className="tl-time">{new Date(h.changed_at).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{h.user_name ? ` · ${h.user_name}` : ""}{h.seconds_in_prev ? ` · ${h.seconds_in_prev >= 86400 ? `${Math.round(h.seconds_in_prev / 86400)}d` : h.seconds_in_prev >= 3600 ? `${Math.round(h.seconds_in_prev / 3600)}h` : "<1h"} in previous stage` : ""}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {editing && <EditDeal opp={opp} users={users} canReassign={canReassign} onClose={() => setEditing(false)} />}
      {lost && (
        <Modal title="Mark as lost" onClose={() => setLost(null)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); const r = lost.reason === "Other" && lost.note ? lost.note : lost.reason; setLost(null); goStage("closed_lost", { lost_reason: r }); }}>
            <Field label="Why was it lost?"><select value={lost.reason} onChange={(e) => setLost({ ...lost, reason: e.target.value })}><Opt pairs={LOST_REASONS} /></select></Field>
            {lost.reason === "Other" && <Field label="Reason"><input value={lost.note} onChange={(e) => setLost({ ...lost, note: e.target.value })} required /></Field>}
            <button className="btn">Mark lost</button>
          </form>
        </Modal>
      )}
      {win && (
        <Modal title="Mark as won" onClose={() => setWin(null)}>
          <div className="stack">
            <p className="muted">{acceptedQuote ? `The order will be built from ${acceptedQuote.number}.` : "The order will use this deal's value and requested products."} It can only ever be created once.</p>
            <label className="check-row"><input type="checkbox" checked={win.invoice} onChange={(e) => setWin({ ...win, invoice: e.target.checked })} /><span>Also create the invoice</span></label>
            <button className="btn" onClick={() => { const w = win; setWin(null); goStage("closed_won", { convert_on_win: true, create_invoice: w.invoice, quote_id: acceptedQuote?.id }); }}>Create order and mark won</button>
            <button className="btn btn-ghost" onClick={() => { setWin(null); goStage("closed_won", { convert_on_win: false }); }}>Just mark won (order comes later)</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function EditDeal({ opp, users, canReassign, onClose }) {
  const router = useRouter();
  const [f, setF] = useState({
    title: opp.title || "", value: opp.value ?? "", monthly_value: opp.monthly_value ?? "", owner_id: opp.owner_id || "",
    priority: opp.priority, lead_source: opp.lead_source || "", occasion: opp.occasion || "",
    product_requested: opp.product_requested || "", required_date: opp.required_date ? String(opp.required_date).slice(0, 10) : "",
    expected_close: opp.expected_close ? String(opp.expected_close).slice(0, 10) : "",
    next_action: opp.next_action || "", next_follow_up: opp.next_follow_up ? String(opp.next_follow_up).slice(0, 10) : "",
    notes: opp.notes || "",
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault();
    const r = await send("/api/crm/opportunities", "PATCH", { id: opp.id, edit: true, ...f });
    if (r.ok) { toast("Deal updated"); router.refresh(); onClose(); }
  }
  const b2b = opp.pipeline === "b2b";
  return (
    <Modal title="Edit deal" onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Field label="Deal name"><input value={f.title} onChange={set("title")} required /></Field>
        <div className="form-grid-2">
          <Field label={b2b ? "Deal value ($, total)" : "Estimated order value ($)"}><input type="number" min="0" step="0.01" value={f.value} onChange={set("value")} /></Field>
          {b2b ? <Field label="Est. monthly contract value ($)"><input type="number" min="0" step="0.01" value={f.monthly_value} onChange={set("monthly_value")} /></Field>
            : <Field label="Occasion"><select value={f.occasion} onChange={set("occasion")}><Opt blank="—" pairs={OCCASIONS} /></select></Field>}
          <Field label="Owner"><select value={f.owner_id} onChange={set("owner_id")} disabled={!canReassign}><Opt pairs={users.map((u) => [u.id, u.name])} /></select></Field>
          <Field label="Priority"><select value={f.priority} onChange={set("priority")}><Opt pairs={PRIORITIES} /></select></Field>
          <Field label="Lead source"><select value={f.lead_source} onChange={set("lead_source")}><Opt blank="—" pairs={LEAD_SOURCES} /></select></Field>
          <Field label="Required / event date"><input type="date" value={f.required_date} onChange={set("required_date")} /></Field>
          <Field label="Expected close"><input type="date" value={f.expected_close} onChange={set("expected_close")} /></Field>
        </div>
        <Field label={b2b ? "Product requirements" : "Product or arrangement requested"}><input value={f.product_requested} onChange={set("product_requested")} /></Field>
        <div className="form-grid-2">
          <Field label="Next action"><input value={f.next_action} onChange={set("next_action")} /></Field>
          <Field label="Next follow-up" hint="Creates / moves the matching task"><input type="date" value={f.next_follow_up} onChange={set("next_follow_up")} /></Field>
        </div>
        <Field label="Notes"><textarea rows={3} value={f.notes} onChange={set("notes")} /></Field>
        <button className="btn">Save</button>
      </form>
    </Modal>
  );
}
