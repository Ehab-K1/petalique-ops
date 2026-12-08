"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast, toastUndo } from "../client";
import { send, fmtWhen, money0 } from "./kit";
import QuickActions from "./QuickActions";
import Timeline from "./Timeline";
import TaskList from "./TaskList";
import LeadForm from "./LeadForm";
import ContactEdit from "./ContactEdit";
import NewDeal from "./NewDeal";
import Photos from "../Photos";
import { stageLabel, CONSENT_TYPES } from "@/lib/crm-constants";
import { fmtDate, money, StatusPill, localDateISO } from "../ui";

const CONSENT_LABEL = Object.fromEntries(CONSENT_TYPES);

/* CASL: implied consent runs 6 months from an inquiry, 2 years from a purchase. */
function consentNote(r, hasOrders) {
  if (r.consent_type === "implied" && r.consent_date) {
    const months = hasOrders ? 24 : 6;
    const end = new Date(String(r.consent_date).slice(0, 10) + "T00:00:00");
    end.setMonth(end.getMonth() + months);
    const expired = end < new Date();
    return `${expired ? "expired" : "valid until"} ${end.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" })}`;
  }
  if (r.consent_type === "express" && r.consent_date) return `since ${fmtDate(r.consent_date)}`;
  return "";
}

/*
 * Account (business) and contact (person) profile: everything about one
 * prospect — contact info, stage, deals, tasks, timeline, quotes, invoices,
 * orders, payments and contracts — with quick actions on top.
 */
export default function Profile(props) {
  const { kind, record: r, contacts, opps, tasks, activities, audit, orders, invoices, payments,
    contracts, pos, agreements, users, business, me } = props;
  const router = useRouter();
  const isAccount = kind === "account";
  const [editing, setEditing] = useState(false);
  const [contactEdit, setContactEdit] = useState(null);
  const [newDeal, setNewDeal] = useState(false);
  const pipeline = isAccount || r.kind === "b2b" ? "b2b" : "b2c";
  const openOpps = opps.filter((o) => o.status === "open");
  const primary = isAccount ? contacts[0] : r;
  const url = isAccount ? "/api/crm/accounts" : "/api/crm/contacts";
  const ltv = orders.filter((o) => o.status !== "cancelled").reduce((s, o) => s + Number(o.total || 0), 0);
  const collected = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const outstanding = invoices.filter((i) => i.kind === "invoice" && i.status !== "void").reduce((s, i) => s + Math.max(0, Number(i.total) - Number(i.paid)), 0);
  const nextTask = tasks.find((t) => t.status === "open");
  const ctx = isAccount ? { account_id: r.id } : { contact_id: r.id };

  async function remove() {
    const res = await send(url, "DELETE", { id: r.id });
    if (res.ok) {
      toastUndo(`${r.name} moved to trash`, async () => { await send(url, "PATCH", { id: r.id, restore: true }); router.refresh(); });
      router.push("/crm/leads");
    }
  }
  async function optOut() {
    if (!window.confirm(`Record that ${r.name} has opted out? All automated cadences for them stop immediately.`)) return;
    const res = await send("/api/crm/contacts", "PATCH", { id: r.id, opt_out: true });
    if (res.ok) { toast("Opt-out recorded — cadences stopped"); router.refresh(); }
  }

  const editInitial = isAccount ? { ...r } : { ...r };

  return (
    <>
      <div className="crumbs">
        <Link href="/crm/leads">Leads &amp; prospects</Link><span>›</span>
        {!isAccount && r.account_id && <><Link href={`/crm/accounts/${r.account_id}`}>{r.account_name}</Link><span>›</span></>}
        <span>{r.name}</span>
      </div>
      <div className="detail-head">
        <div>
          <div className="detail-title">
            <span className="monogram lg" aria-hidden="true">{(r.name || "?").trim().charAt(0).toUpperCase()}</span>
            {r.name}
            <span className="pill pill-gray" style={{ textTransform: "capitalize" }}>{r.status}</span>
            {r.archived_at && <span className="pill pill-amber">Archived</span>}
            {!isAccount && r.consent_type === "unsubscribed" && <span className="pill pill-rust">Opted out</span>}
            {r.customer_id && <Link className="pill pill-green" href={`/customers/${r.customer_id}`}>Customer record</Link>}
          </div>
          <div className="detail-sub">
            {isAccount
              ? [r.industry, r.city, r.website].filter(Boolean).join(" · ") || "No company details yet"
              : [r.title, r.phone, r.email].filter(Boolean).join(" · ") || "No contact details yet"}
            {" · "}owner {r.owner_name || "unassigned"}
          </div>
        </div>
        <div className="detail-actions">
          <button className="btn btn-sm" onClick={() => setNewDeal(true)}>+ New deal</button>
          <button className="btn btn-ghost btn-sm" onClick={() => (isAccount || r.kind === "b2c" ? setEditing(true) : setContactEdit(r))}>Edit</button>
          {!isAccount && r.consent_type !== "unsubscribed" && <button className="btn btn-ghost btn-sm" onClick={optOut}>Record opt-out</button>}
          <button className="btn-danger btn" onClick={remove}>Delete</button>
        </div>
      </div>

      <div className="kpis">
        <div className="card kpi"><div className="kpi-label">Current stage</div><div className="kpi-value" style={{ fontSize: 16 }}>{openOpps[0] ? stageLabel(openOpps[0].pipeline, openOpps[0].stage) : opps[0] ? stageLabel(opps[0].pipeline, opps[0].stage) : "No deal yet"}</div>
          <div className="kpi-sub">{openOpps.length} open deal{openOpps.length === 1 ? "" : "s"} · {money0(openOpps.reduce((s, o) => s + Number(o.value || 0), 0))}</div></div>
        <div className="card kpi"><div className="kpi-label">Next scheduled action</div><div className="kpi-value" style={{ fontSize: 15 }}>{nextTask ? nextTask.title : "None"}</div>
          <div className={"kpi-sub" + (nextTask && String(nextTask.due_date).slice(0, 10) < localDateISO() ? " bad" : "")}>{nextTask ? fmtDate(nextTask.due_date) : "add a task or log a call"}</div></div>
        <div className="card kpi"><div className="kpi-label">Booked orders</div><div className="kpi-value">{money0(ltv)}</div><div className="kpi-sub">{orders.length} orders</div></div>
        <div className="card kpi"><div className="kpi-label">Collected / outstanding</div><div className="kpi-value">{money0(collected)}</div><div className={"kpi-sub" + (outstanding > 0 ? " bad" : "")}>{money0(outstanding)} owing</div></div>
      </div>

      <div className="profile-grid">
        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <QuickActions ctx={ctx} users={users} business={business} me={me} pipeline={pipeline}
              person={{ name: primary?.name || r.name, email: primary?.email || r.email, company: isAccount ? r.name : r.account_name, occasion: r.occasion, date: r.required_date ? fmtDate(r.required_date) : "", consent: primary?.consent_type }}
              quoteHref={`/invoices?new=quote${r.customer_id ? `&customer=${r.customer_id}` : ""}${openOpps[0] ? `&opportunity=${openOpps[0].id}` : ""}`} />
          </div>

          <div className="card">
            <div className="card-title">Deals <span className="spacer" /><button className="btn btn-ghost btn-sm" onClick={() => setNewDeal(true)}>+ New deal</button></div>
            {opps.length === 0 && <div className="empty" style={{ padding: "10px 0" }}>No deals yet.</div>}
            {opps.map((o) => (
              <Link href={`/crm/opportunities/${o.id}`} className="row row-link" key={o.id} style={{ display: "flex" }}>
                <div className="row-main">
                  <div className="row-title">{o.title} · {money0(o.value)}</div>
                  <div className="row-sub">{o.pipeline.toUpperCase()} · {o.owner_name || "unassigned"}{o.next_action && o.status === "open" ? ` · next: ${o.next_action}` : ""}</div>
                </div>
                <div className="row-side"><span className={"pill " + (o.status === "won" ? "pill-green" : o.status === "lost" ? "pill-gray" : "pill-gold")}>{stageLabel(o.pipeline, o.stage)}</span></div>
              </Link>
            ))}
          </div>

          <div className="card">
            <div className="card-title">Open tasks</div>
            <TaskList tasks={tasks} users={users} />
          </div>

          <div className="card">
            <div className="card-title">Activity timeline</div>
            <Timeline activities={activities} audit={audit} />
          </div>
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div className="card">
            <div className="card-title">{isAccount ? "Company" : "Contact"}</div>
            <dl className="kv">
              {isAccount ? <>
                <dt>Industry</dt><dd>{r.industry || "—"}</dd>
                <dt>Address</dt><dd>{[r.address, r.city].filter(Boolean).join(", ") || "—"}</dd>
                <dt>Locations</dt><dd>{r.locations_count || "—"}</dd>
                <dt>Phone</dt><dd>{r.phone || "—"}</dd>
                <dt>Website</dt><dd>{r.website ? <a className="link-green" href={/^https?:/.test(r.website) ? r.website : `https://${r.website}`} target="_blank" rel="noreferrer">{r.website}</a> : "—"}</dd>
                <dt>Instagram</dt><dd>{r.instagram || "—"}</dd>
                <dt>LinkedIn</dt><dd>{r.linkedin || "—"}</dd>
                <dt>Current supplier</dt><dd>{r.existing_supplier || "—"}</dd>
                <dt>Buys</dt><dd>{[r.purchase_frequency, r.est_order_qty].filter(Boolean).join(" · ") || "—"}</dd>
                <dt>Monthly budget</dt><dd>{r.est_monthly_budget ? money(r.est_monthly_budget) : "—"}</dd>
                <dt>Annual potential</dt><dd>{r.annual_potential ? money(r.annual_potential) : r.est_monthly_budget ? `${money(r.est_monthly_budget * 12)} (est.)` : "—"}</dd>
                <dt>Lead score</dt><dd>{r.lead_score ?? "—"}</dd>
              </> : <>
                <dt>Phone</dt><dd>{r.phone ? <a href={`tel:${r.phone}`}>{r.phone}</a> : "—"}</dd>
                <dt>Email</dt><dd>{r.email || "—"}</dd>
                <dt>Instagram</dt><dd>{r.instagram || "—"}</dd>
                <dt>Prefers</dt><dd>{r.preferred_channel || "—"}</dd>
                {r.kind === "b2c" && <>
                  <dt>Occasion</dt><dd>{r.occasion || "—"}</dd>
                  <dt>Wants</dt><dd>{r.requested_arrangement || "—"}</dd>
                  <dt>Colours</dt><dd>{r.preferred_colours || "—"}</dd>
                  <dt>Budget</dt><dd>{r.budget ? money(r.budget) : "—"}</dd>
                  <dt>Needed by</dt><dd>{r.required_date ? fmtDate(r.required_date) : "—"}</dd>
                  <dt>Delivery</dt><dd>{r.fulfillment_pref || "—"}</dd>
                </>}
                {r.kind === "b2b" && <><dt>Decision-maker</dt><dd>{r.is_decision_maker ? "Yes" : "No"}</dd></>}
              </>}
              <dt>Lead source</dt><dd>{r.lead_source || "—"}</dd>
              {!isAccount && <><dt>Consent</dt><dd>{CONSENT_LABEL[r.consent_type] || "—"} {consentNote(r, orders.length > 0) && <span className="muted">({consentNote(r, orders.length > 0)})</span>}</dd></>}
              <dt>Added</dt><dd>{fmtWhen(r.created_at)}</dd>
            </dl>
            {r.notes && <p style={{ marginTop: 10, whiteSpace: "pre-wrap", fontSize: 13 }}>{r.notes}</p>}
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--rule)" }}>
              <Photos entity={isAccount ? "account" : "contact"} entityId={r.id}
                kinds={[["card", "Business card"], ["photo", isAccount ? "Their space" : "Photos"]]} compact />
            </div>
          </div>

          {isAccount && (
            <div className="card">
              <div className="card-title">People <span className="spacer" /><button className="btn btn-ghost btn-sm" onClick={() => setContactEdit("new")}>+ Add</button></div>
              {contacts.length === 0 && <div className="muted">No decision-maker yet — add who signs off on florals.</div>}
              {contacts.map((c) => (
                <div className="row" key={c.id} style={{ padding: "7px 0" }}>
                  <div className="row-main">
                    <div className="row-title"><Link className="link-green" href={`/crm/contacts/${c.id}`}>{c.name}</Link>
                      {c.is_primary && <span className="pill pill-green" style={{ marginLeft: 6 }}>Primary</span>}
                      {c.is_decision_maker && <span className="pill pill-gold" style={{ marginLeft: 6 }}>Decision-maker</span>}</div>
                    <div className="row-sub">{[c.title, c.phone, c.email].filter(Boolean).join(" · ")}{c.consent_type === "unsubscribed" ? " · opted out" : ""}</div>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={() => setContactEdit(c)}>Edit</button>
                </div>
              ))}
            </div>
          )}

          {isAccount && (contracts.length > 0 || pos.length > 0 || agreements.length > 0) && (
            <div className="card">
              <div className="card-title">Contracts, POs &amp; pricing <span className="spacer" /><Link className="btn btn-ghost btn-sm" href={`/crm/contracts?account=${r.id}`}>Manage</Link></div>
              {contracts.map((c) => (
                <div className="row" key={`c${c.id}`} style={{ padding: "6px 0" }}>
                  <div className="row-main"><div className="row-title">{c.title}</div>
                    <div className="row-sub">{c.status} · {c.start_date ? fmtDate(c.start_date) : "?"} – {c.end_date ? fmtDate(c.end_date) : "open"}{c.est_monthly_value ? ` · ${money0(c.est_monthly_value)}/mo` : ""}</div></div>
                </div>
              ))}
              {pos.slice(0, 6).map((p) => (
                <Link key={`p${p.id}`} href={`/crm/po/${p.id}`} className="row row-link" style={{ display: "flex", padding: "6px 0" }}>
                  <div className="row-main"><div className="row-title">PO {p.po_number || `#${p.id}`}{p.recurrence ? " · recurring" : ""}</div>
                    <div className="row-sub">{p.fulfilment_date ? fmtDate(p.fulfilment_date) : "no date"} · {p.status}</div></div>
                </Link>
              ))}
              {agreements.length > 0 && <div className="muted" style={{ marginTop: 6 }}>{agreements.length} agreed price{agreements.length > 1 ? "s" : ""} on file</div>}
            </div>
          )}

          <div className="card">
            <div className="card-title">Orders</div>
            {orders.length === 0 && <div className="muted">No orders yet.</div>}
            {orders.slice(0, 8).map((o) => (
              <Link key={o.id} href={`/orders/${o.id}`} className="row row-link" style={{ display: "flex", padding: "6px 0" }}>
                <div className="row-main"><div className="row-title">#{o.id} · {fmtDate(o.delivery_date)} · {money(o.total)}</div>
                  <div className="row-sub">{(o.items_desc || "").slice(0, 60)} · {o.payment_status}</div></div>
                <StatusPill status={o.status} />
              </Link>
            ))}
          </div>

          <div className="card">
            <div className="card-title">Quotes &amp; invoices</div>
            {invoices.length === 0 && <div className="muted">None yet.</div>}
            {invoices.slice(0, 8).map((i) => (
              <Link key={i.id} href={`/invoices?open=${i.id}`} className="row row-link" style={{ display: "flex", padding: "6px 0" }}>
                <div className="row-main"><div className="row-title">{i.number} · {money(i.total)}</div>
                  <div className="row-sub">{i.kind === "quote" ? "Quote" : "Invoice"} · {i.status}{i.kind === "invoice" ? ` · paid ${money(i.paid)}` : ""}</div></div>
              </Link>
            ))}
          </div>

          <div className="card">
            <div className="card-title">Payments</div>
            {payments.length === 0 && <div className="muted">No payments recorded.</div>}
            {payments.slice(0, 8).map((p) => (
              <div className="row" key={p.id} style={{ padding: "6px 0" }}>
                <div className="row-main"><div className="row-title">{money(p.amount)}</div><div className="row-sub">{fmtDate(p.paid_date)} · {p.method}{p.order_id ? ` · order #${p.order_id}` : ""}</div></div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {editing && <LeadForm kind={isAccount ? "b2b" : "b2c"} initial={editInitial} editId={r.id} users={users} onClose={() => setEditing(false)} />}
      {contactEdit && <ContactEdit contact={contactEdit === "new" ? null : contactEdit} accountId={isAccount ? r.id : r.account_id} onClose={() => setContactEdit(null)} />}
      {newDeal && <NewDeal pipeline={pipeline} users={users}
        links={isAccount ? { account_id: r.id, contact_id: contacts[0]?.id } : { contact_id: r.id, account_id: r.account_id }}
        defaultTitle={isAccount ? r.name : `${r.name}${r.occasion ? ` — ${r.occasion}` : ""}`}
        onClose={() => setNewDeal(false)} />}
    </>
  );
}
