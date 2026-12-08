"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Segmented, toast, toastUndo } from "../client";
import { send, Opt, fmtWhen, dateLabel, localToday, money0, MoreFilters, MoreMenu } from "./kit";
import LeadForm, { blankB2B, blankB2C } from "./LeadForm";
import ScanCard, { fieldsToForm } from "./ScanCard";
import { INDUSTRIES, OCCASIONS, LEAD_SOURCES } from "@/lib/crm-constants";
import { fmtDate } from "../ui";
import { IconUpload, IconArchive, IconUndo } from "../icons";

export default function Leads({ accounts, people, users, me, archived, canReassign, canExport }) {
  const router = useRouter();
  const today = localToday();
  const [kind, setKind] = useState("b2b");
  const [layout, setLayout] = useState("table");
  const [q, setQ] = useState("");
  const [owner, setOwner] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [seg, setSeg] = useState("");
  const [creating, setCreating] = useState(null);
  const [scan, setScan] = useState(null); // { kind, initial, pending } after a card scan

  function onScanned({ fields, pending }) {
    const k = fields?.kind || (kind === "b2c" ? "b2c" : "b2b");
    const initial = fieldsToForm(k, fields, k === "b2b" ? blankB2B() : blankB2C());
    setScan({ kind: k, initial, pending });
  }

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const n = p.get("new");
    if (n === "b2b" || n === "b2c") { setKind(n); setCreating(n); }
    if (p.get("kind") === "b2c") setKind("b2c");
  }, []);

  const list = kind === "b2b" ? accounts : people;
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return list.filter((r) => {
      if (owner === "none" ? r.owner_id : owner && String(r.owner_id) !== owner) return false;
      if (status && r.status !== status) return false;
      if (source && r.lead_source !== source) return false;
      if (seg && (kind === "b2b" ? r.industry : r.occasion) !== seg) return false;
      if (s && ![r.name, r.email, r.phone, r.dm_name, r.dm_email, r.dm_phone, r.city, r.website, r.instagram, r.requested_arrangement, r.notes]
        .filter(Boolean).some((v) => String(v).toLowerCase().includes(s))) return false;
      return true;
    });
  }, [list, q, owner, status, source, seg, kind]);

  async function patch(r, body, msg) {
    const url = kind === "b2b" ? "/api/crm/accounts" : "/api/crm/contacts";
    const res = await send(url, "PATCH", { id: r.id, ...body });
    if (res.ok) { if (msg) toast(msg); router.refresh(); }
    return res;
  }
  async function archive(r) {
    const res = await patch(r, { archive: !archived });
    if (res.ok) {
      if (!archived) toastUndo(`${r.name} archived — open deals moved to Nurture`, () => patch(r, { archive: false }, "Restored"));
      else toast(`${r.name} restored`);
    }
  }

  const href = (r) => (kind === "b2b" ? `/crm/accounts/${r.id}` : `/crm/contacts/${r.id}`);
  const statuses = kind === "b2b"
    ? [["prospect", "Prospect"], ["qualified", "Qualified"], ["customer", "Customer"], ["unqualified", "Unqualified"], ["churned", "Churned"]]
    : [["new", "New"], ["contacted", "Contacted"], ["qualified", "Qualified"], ["customer", "Customer"], ["nurture", "Nurture"], ["unqualified", "Unqualified"]];
  const statusLabel = Object.fromEntries(statuses);

  function ownerSelect(r) {
    return (
      <select className="inline-select quiet" value={r.owner_id || ""} aria-label="Owner"
        disabled={!canReassign && r.owner_id && r.owner_id !== me.id}
        onChange={(e) => patch(r, { owner_id: e.target.value || null, cascade: true }, "Owner updated")}>
        <option value="">Unassigned</option>
        <Opt pairs={users.filter((u) => canReassign || u.id === me.id || u.id === r.owner_id).map((u) => [u.id, u.name])} />
      </select>
    );
  }

  function exportCsv() {
    window.location.href = `/api/crm/export?report=${kind === "b2b" ? "accounts" : "leads"}`;
  }

  return (
    <>
      <div className="filters">
        <Segmented options={[["b2b", `Businesses (${accounts.length})`], ["b2c", `People (${people.length})`]]} value={kind} onChange={(v) => { setKind(v); setSeg(""); setStatus(""); }} />
        <span className="spacer" />
        <button className="btn btn-sm" onClick={() => setCreating(kind)}>+ New {kind === "b2b" ? "prospect" : "lead"}</button>
        <ScanCard onResult={onScanned} />
        <Link className="btn btn-ghost btn-sm" href="/crm/leads/import" title="ZoomInfo, Apollo or any spreadsheet"><IconUpload size={13} /> Import CSV</Link>
        <MoreMenu items={[
          canExport && { label: `Export ${kind === "b2b" ? "businesses" : "people"} to CSV`, onClick: exportCsv },
          { label: archived ? "Back to active leads" : "View archived leads", href: archived ? "/crm/leads" : "/crm/leads?archived=1" },
        ]} />
      </div>
      <div className="filters">
        <div className="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
          <input placeholder="Search name, email, phone, city, notes…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search leads" />
        </div>
        <Segmented options={[["table", "Table"], ["grid", "Grid"]]} value={layout} onChange={setLayout} />
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
          <option value="">All owners</option><option value={String(me.id)}>Mine</option><option value="none">Unassigned</option>
          <Opt pairs={users.filter((u) => u.id !== me.id).map((u) => [String(u.id), u.name])} />
        </select>
        <MoreFilters count={[status, seg, source].filter(Boolean).length} onClear={() => { setStatus(""); setSeg(""); setSource(""); }}>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Any status</option><Opt pairs={statuses} /></select>
          <select value={seg} onChange={(e) => setSeg(e.target.value)} aria-label={kind === "b2b" ? "Industry" : "Occasion"}>
            <option value="">{kind === "b2b" ? "All industries" : "All occasions"}</option><Opt pairs={kind === "b2b" ? INDUSTRIES : OCCASIONS} />
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source"><option value="">All sources</option><Opt pairs={LEAD_SOURCES} /></select>
        </MoreFilters>
        {filtered.length !== list.length && <span className="muted">{filtered.length} of {list.length} shown</span>}
      </div>

      {filtered.length === 0 && (
        <div className="card empty">
          {list.length === 0
            ? (kind === "b2b"
              ? "No business prospects yet. Add the venues, planners and offices you want standing orders from — or import a ZoomInfo list."
              : "No B2C leads yet. Web-form inquiries appear here automatically; you can also add DMs and walk-ins by hand.")
            : "Nothing matches these filters."}
        </div>
      )}

      {layout === "table" && filtered.length > 0 && (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="dtable">
              <thead><tr>
                {kind === "b2b" ? <>
                  <th>Company</th><th>Decision-maker</th><th>Industry</th><th className="num">Monthly budget</th>
                </> : <>
                  <th>Name</th><th>Contact</th><th>Occasion</th><th className="num">Budget</th>
                </>}
                <th>Status</th><th>Owner</th><th>Last contact</th><th>Next follow-up</th><th></th>
              </tr></thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id}>
                    <td><Link className="rowlink" href={href(r)}>{r.name}</Link>
                      <div className="sub">{kind === "b2b" ? [r.city, r.lead_source].filter(Boolean).join(" · ") : [r.lead_source, r.customer_id ? "existing customer" : ""].filter(Boolean).join(" · ")}</div></td>
                    {kind === "b2b" ? <>
                      <td>{r.dm_name || <span className="muted">—</span>}<div className="sub">{[r.dm_title, r.dm_email || r.dm_phone].filter(Boolean).join(" · ")}</div></td>
                      <td>{r.industry || "—"}</td>
                      <td className="num">{r.est_monthly_budget ? money0(r.est_monthly_budget) : "—"}</td>
                    </> : <>
                      <td>{r.phone || "—"}<div className="sub">{r.email}</div></td>
                      <td>{r.occasion || "—"}{r.required_date && <div className="sub">{fmtDate(r.required_date)}</div>}</td>
                      <td className="num">{r.budget ? money0(r.budget) : "—"}</td>
                    </>}
                    <td><span className={"pill " + (r.status === "customer" ? "pill-green" : r.status === "qualified" ? "pill-gold" : "pill-gray")}>{statusLabel[r.status] || r.status}</span>
                      {r.open_deals > 0 && <div className="sub">{r.open_deals} open deal{r.open_deals > 1 ? "s" : ""}</div>}
                      {r.consent_type === "unsubscribed" && <div className="sub" style={{ color: "var(--rust)" }}>opted out</div>}</td>
                    <td>{ownerSelect(r)}</td>
                    <td>{r.last_contact ? fmtWhen(r.last_contact) : "Never"}</td>
                    <td style={r.next_follow_up && String(r.next_follow_up).slice(0, 10) < today ? { color: "var(--rust)" } : undefined}>
                      {r.next_follow_up ? dateLabel(r.next_follow_up, today) : "—"}</td>
                    <td style={{ width: 40 }}>
                      <button className={"icon-btn row-act" + (archived ? "" : " danger")} onClick={() => archive(r)}
                        title={archived ? `Restore ${r.name}` : `Archive ${r.name}`} aria-label={archived ? `Restore ${r.name}` : `Archive ${r.name}`}>
                        {archived ? <IconUndo size={14} /> : <IconArchive size={14} />}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {layout === "grid" && filtered.length > 0 && (
        <div className="lead-grid">
          {filtered.map((r) => (
            <div className="card lead-card" key={r.id}>
              <Link href={href(r)} className="lc-name">{r.name}</Link>
              <div className="lc-sub">
                {kind === "b2b"
                  ? [r.industry, r.city].filter(Boolean).join(" · ") || "—"
                  : [r.occasion, r.required_date ? fmtDate(r.required_date) : ""].filter(Boolean).join(" · ") || "—"}
              </div>
              <div className="lc-sub" style={{ marginTop: 6 }}>
                {kind === "b2b" ? (r.dm_name ? `${r.dm_name}${r.dm_title ? `, ${r.dm_title}` : ""}` : "No decision-maker yet") : [r.phone, r.email].filter(Boolean).join(" · ")}
              </div>
              <div className="lc-row">
                <span className="pill pill-gray">{statusLabel[r.status] || r.status}</span>
                {r.open_deals > 0 && <span className="pill pill-green">{r.open_deals} open</span>}
                {r.lead_score != null && <span className="pill pill-gold">Score {r.lead_score}</span>}
              </div>
              <div className="lc-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <span className="muted" style={{ fontSize: 12 }}>{r.owner_name || "Unassigned"} · {r.last_contact ? fmtWhen(r.last_contact) : "never contacted"}</span>
                <button className={"icon-btn" + (archived ? "" : " danger")} onClick={() => archive(r)}
                  title={archived ? "Restore" : "Archive"} aria-label={archived ? `Restore ${r.name}` : `Archive ${r.name}`}>
                  {archived ? <IconUndo size={14} /> : <IconArchive size={14} />}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {creating && <LeadForm kind={creating} users={users} onClose={(d) => { setCreating(null); if (d?.id) router.push(creating === "b2b" ? `/crm/accounts/${d.id}` : `/crm/contacts/${d.id}`); }} />}
      {scan && (
        <LeadForm kind={scan.kind} initial={scan.initial} initialPhotos={scan.pending} users={users}
          onClose={(d) => { const k = scan.kind; setScan(null); if (d?.id) router.push(k === "b2b" ? `/crm/accounts/${d.id}` : `/crm/contacts/${d.id}`); }} />
      )}
    </>
  );
}
