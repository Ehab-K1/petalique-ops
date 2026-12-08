import Nav from "@/components/Nav";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { can, ownerScope } from "@/lib/permissions";
import { buildReport, REPORTS } from "@/lib/reports";
import { resolveRange } from "@/lib/metrics";
import { SalesSubNav } from "@/components/crm/kit";
import SalesFilters from "@/components/crm/SalesFilters";

export const dynamic = "force-dynamic";

function fmt(v, type) {
  if (v == null || v === "") return "—";
  if (type === "$") return "$" + Number(v).toLocaleString("en-CA", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  if (type === "%") return `${Number(v).toFixed(1)}%`;
  if (type === "n") return Number(v).toLocaleString("en-CA", { maximumFractionDigits: 1 });
  return String(v);
}

export default async function SalesReports({ searchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const scope = ownerScope(user, crm);
  const available = REPORTS.filter((r) => !r.team || !scope);
  const key = available.find((r) => r.key === sp?.report)?.key || available[0].key;
  const range = resolveRange(sp);
  const report = await buildReport(sql, crm, key, { ...range, owner: scope });
  const qs = new URLSearchParams(Object.entries(sp || {}).filter(([k, v]) => k !== "report" && v)).toString();
  const exportHref = `/api/crm/export?report=${key}${qs ? `&${qs}` : ""}`;
  const totals = report.columns.filter((c) => c.type === "$" || (c.type === "n" && !/avg|median|days/i.test(c.key)));
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1300 }}>
        <div className="page-title">Sales reports</div>
        <div className="page-sub">{range.label}{scope ? " · your records only" : ""}. Operations reports (revenue, expenses, invoice aging) stay on the main <Link className="link-green" href="/reports">Reports</Link> page.</div>
        <SalesSubNav canTeam={can(user, "crm.team", crm)} />
        <div className="chip-group" style={{ marginBottom: 12 }}>
          {available.map((r) => (
            <Link key={r.key} href={`/crm/reports?report=${r.key}${qs ? `&${qs}` : ""}`} className={"chip" + (r.key === key ? " on" : "")}>{r.label}</Link>
          ))}
        </div>
        <Suspense><SalesFilters users={[]} showPipeline={false} showOwner={false} showSource={false} showCategory={false} /></Suspense>
        <div className="card" style={{ padding: 0 }}>
          <div className="quick-actions" style={{ padding: "12px 16px", justifyContent: "space-between", borderBottom: "1px solid var(--border)" }}>
            <strong>{REPORTS.find((r) => r.key === key).label}</strong>
            {can(user, "crm.export", crm) && <a className="btn btn-ghost btn-sm" href={exportHref}>Export CSV</a>}
          </div>
          <div className="table-wrap">
            <table className="dtable">
              <thead><tr>{report.columns.map((c) => <th key={c.key} className={c.type !== "text" ? "num" : ""}>{c.label}</th>)}</tr></thead>
              <tbody>
                {report.rows.map((r, i) => <tr key={i}>{report.columns.map((c) => <td key={c.key} className={c.type !== "text" ? "num" : ""}>{fmt(r[c.key], c.type)}</td>)}</tr>)}
                {report.rows.length > 1 && totals.length > 0 && !["pipeline_conversion", "cycle", "b2b_vs_b2c"].includes(key) && (
                  <tr>{report.columns.map((c, i) => <td key={c.key} className={c.type !== "text" ? "num" : ""}><strong>{i === 0 ? "Total" : totals.includes(c) ? fmt(report.rows.reduce((s, r) => s + Number(r[c.key] || 0), 0), c.type) : ""}</strong></td>)}</tr>
                )}
              </tbody>
            </table>
            {report.rows.length === 0 && <div className="empty">No data for this period yet.</div>}
          </div>
          {report.note && <div className="field-hint" style={{ padding: "10px 16px" }}>{report.note}</div>}
        </div>
      </div>
    </>
  );
}
