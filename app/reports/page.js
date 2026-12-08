import Nav from "@/components/Nav";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db, getBusiness } from "@/lib/db";
import { getAppPerms, appCan } from "@/lib/app-perms";
import { resolvePeriod, comparePeriod, stepPeriod } from "@/lib/periods";
import { loadReport, REPORT_VIEWS, REPORT_DOWNLOADS } from "@/lib/studio-reports";
import ReportsBar from "@/components/reports/ReportsBar";
import {
  OverviewView, PnlView, SalesView, CustomersView, OperationsView, CashView, HstView, TeamView,
} from "@/components/reports/views";

export const dynamic = "force-dynamic";

/* Views that are about "right now" or a filing period don't compare */
const NO_COMPARE = new Set(["cash", "hst", "operations", "team"]);

export default async function ReportsPage({ searchParams }) {
  const user = await requireUser();
  const sql = await db();
  const sp = (await searchParams) || {};
  const perms = await getAppPerms(sql);
  const allowed = REPORT_VIEWS.filter(([, , perm]) => appCan(user, perm, perms));

  if (!allowed.length) {
    return (
      <>
        <Nav user={user} />
        <div className="page">
          <div className="page-title">Reports</div>
          <div className="card" style={{ marginTop: 18 }}>
            <div className="empty">Reports aren't switched on for your role. The studio owner can turn them on in Settings → Roles &amp; permissions.</div>
          </div>
        </div>
      </>
    );
  }

  const view = allowed.some(([k]) => k === sp.view) ? sp.view : allowed[0][0];
  const range = sp.range || (view === "hst" ? "quarter" : "month");
  const P = resolvePeriod({ range, at: sp.at, from: sp.from, to: sp.to });
  const compareMode = ["previous", "last_year", "none"].includes(sp.compare) ? sp.compare : "previous";
  const C = NO_COMPARE.has(view) ? null : comparePeriod(P, compareMode);
  const basis = sp.basis === "cash" ? "cash" : "accrual";
  const finance = appCan(user, "reports.finance", perms);
  const canExport = appCan(user, "data.export", perms);

  // query string that keeps the chosen period when moving between tabs
  const keep = new URLSearchParams();
  if (sp.range) keep.set("range", sp.range);
  if (sp.at) keep.set("at", sp.at);
  if (sp.range === "custom") { keep.set("from", P.from); keep.set("to", P.last); }
  if (sp.compare) keep.set("compare", sp.compare);
  const qs = keep.toString();

  const [d, business] = await Promise.all([
    loadReport(sql, view, P, C, { basis, finance }),
    getBusiness(sql),
  ]);
  d.qs = qs;

  const prevAt = stepPeriod(P, -1);
  const nextRaw = stepPeriod(P, 1);
  const nextAt = nextRaw && nextRaw <= P.today ? nextRaw : null;
  const dl = new URLSearchParams(keep);
  dl.set("view", view);
  if (basis === "cash") dl.set("basis", "cash");
  if (!sp.range) dl.set("range", range);
  const downloads = canExport
    ? (REPORT_DOWNLOADS[view] || []).map(([section, label]) => ({ label, href: `/api/reports/export?${dl.toString()}&section=${section}` }))
    : [];

  const title = REPORT_VIEWS.find(([k]) => k === view)[1];
  const tabHref = (k) => `/reports?${qs}${qs ? "&" : ""}view=${k}`;

  return (
    <>
      <Nav user={user} />
      <div className="page reports-page">
        <div className="page-head">
          <div>
            <div className="page-title">Reports</div>
            <div className="page-sub">
              <span className="print-only">{business.name} · {title} · </span>
              {P.label}{P.running ? " so far" : ""}{C ? `, compared with ${C.label}` : ""}
            </div>
          </div>
        </div>

        <nav className="subnav no-print" aria-label="Reports">
          {allowed.map(([k, label]) => (
            <Link key={k} href={tabHref(k)} className={k === view ? "on" : ""}>{label}</Link>
          ))}
        </nav>

        <ReportsBar
          unit={P.unit}
          label={P.label}
          prevAt={prevAt}
          nextAt={nextAt}
          from={P.from}
          last={P.last}
          compare={NO_COMPARE.has(view) ? "none" : compareMode}
          hideCompare={NO_COMPARE.has(view)}
          showBasis={view === "pnl"}
          basis={basis}
          downloads={downloads}
        />

        {view === "overview" && <OverviewView d={d} P={P} C={C} finance={finance} />}
        {view === "pnl" && <PnlView d={d} P={P} C={C} />}
        {view === "sales" && <SalesView d={d} P={P} C={C} />}
        {view === "customers" && <CustomersView d={d} P={P} C={C} />}
        {view === "operations" && <OperationsView d={d} P={P} />}
        {view === "cash" && <CashView d={d} P={P} />}
        {view === "hst" && <HstView d={d} P={P} business={business} />}
        {view === "team" && <TeamView d={d} P={P} canManageTeam={user.role === "admin"} />}
      </div>
    </>
  );
}
