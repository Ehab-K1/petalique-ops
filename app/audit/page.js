import Nav from "@/components/Nav";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { appCan } from "@/lib/app-perms";
import { auditFilters, auditQuery, loadAudit, isFiltered, AREAS, actionWord } from "@/lib/audit";
import { todayISO, addDays } from "@/lib/dates";
import { initials } from "@/lib/when";
import AuditFilters from "@/components/admin/AuditFilters";
import { IconDownload } from "@/components/icons";

export const dynamic = "force-dynamic";

const PER_PAGE = 60;

const longDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

function dayTitle(d, today) {
  if (d === today) return "Today";
  if (d === addDays(today, -1)) return "Yesterday";
  const dt = new Date(`${d}T12:00:00Z`);
  const sameYear = d.slice(0, 4) === today.slice(0, 4);
  return dt.toLocaleDateString("en-CA", {
    weekday: "long", month: "long", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC",
  });
}

export default async function AuditPage({ searchParams }) {
  const user = await requireUser();
  if (!appCan(user, "audit.view")) {
    return (
      <>
        <Nav user={user} />
        <div className="page admin-page">
          <div className="page-title">Audit log</div>
          <div className="card" style={{ marginTop: 18 }}>
            <div className="empty">The audit log isn't switched on for your role. The studio owner can turn it on in Settings → Roles &amp; permissions.</div>
          </div>
        </div>
      </>
    );
  }

  const sql = await db();
  const sp = (await searchParams) || {};
  const f = auditFilters(sp);
  const today = todayISO();

  const [log, people, actions, pulseRows] = await Promise.all([
    loadAudit(sql, f, { limit: PER_PAGE, offset: (f.page - 1) * PER_PAGE }),
    sql`SELECT id, name, COALESCE(active, true) AS active FROM users ORDER BY name`,
    sql`SELECT action, COUNT(*)::int AS n FROM activity GROUP BY action ORDER BY n DESC, action`,
    sql`SELECT
        COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'America/Toronto')::date = ${today}::date)::int AS today,
        COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'America/Toronto')::date >= ${addDays(today, -6)}::date)::int AS week,
        COUNT(DISTINCT user_id) FILTER (WHERE (created_at AT TIME ZONE 'America/Toronto')::date >= ${addDays(today, -6)}::date)::int AS people,
        COUNT(*) FILTER (WHERE action IN ('deleted', 'purged'))::int AS deleted,
        COUNT(*) FILTER (WHERE action = 'exported')::int AS exported
      FROM activity
      WHERE (created_at AT TIME ZONE 'America/Toronto')::date >= ${addDays(today, -29)}::date`,
  ]);
  const pulse = pulseRows[0] || {};
  const canExport = appCan(user, "data.export");

  // group the page by studio day
  const days = [];
  for (const r of log.rows) {
    const last = days[days.length - 1];
    if (last && last.d === r.day) last.rows.push(r);
    else days.push({ d: r.day, rows: [r] });
  }

  const from = (f.page - 1) * PER_PAGE;
  const pages = Math.max(1, Math.ceil(log.total / PER_PAGE));
  const qs = auditQuery(f);
  const week = addDays(today, -6);
  const month = addDays(today, -29);
  const noun = f.area === "signin" ? "sign-in" : "change";

  return (
    <>
      <Nav user={user} />
      <div className="page admin-page audit-page">
        <div className="page-head">
          <div>
            <div className="page-title">Audit log</div>
            <div className="page-sub">Every change anyone made, and every sign-in, newest first. Nothing here can be edited or removed.</div>
          </div>
          {canExport && (
            <div className="detail-actions">
              <a className="btn btn-ghost btn-sm" href={`/api/audit/export${qs ? `?${qs}` : ""}`} download>
                <IconDownload size={14} /> Download {isFiltered(f) ? "these rows" : "the log"}
              </a>
            </div>
          )}
        </div>

        <div className="kpis report-figs">
          <Link href={`/audit?from=${today}&to=${today}`}>
            <div className="kpi">
              <div className="kpi-label">Changes today</div>
              <div className="kpi-value">{pulse.today || 0}</div>
              <div className="kpi-sub">{longDay(today)}</div>
            </div>
          </Link>
          <Link href={`/audit?from=${week}`}>
            <div className="kpi">
              <div className="kpi-label">Last 7 days</div>
              <div className="kpi-value">{pulse.week || 0}</div>
              <div className="kpi-sub">by {pulse.people || 0} {pulse.people === 1 ? "person" : "people"}</div>
            </div>
          </Link>
          <Link href={`/audit?action=deleted&from=${month}`}>
            <div className="kpi">
              <div className="kpi-label">Deleted, 30 days</div>
              <div className="kpi-value">{pulse.deleted || 0}</div>
              <div className="kpi-sub">all restorable from the trash</div>
            </div>
          </Link>
          <Link href={`/audit?action=exported&from=${month}`}>
            <div className="kpi">
              <div className="kpi-label">Downloads, 30 days</div>
              <div className="kpi-value">{pulse.exported || 0}</div>
              <div className="kpi-sub">reports, backups and lists</div>
            </div>
          </Link>
        </div>

        <AuditFilters
          f={f}
          people={people.map((p) => ({ id: p.id, name: p.name, active: p.active }))}
          areas={AREAS.map(([k, label]) => [k, label])}
          actions={actions.map((a) => [a.action, actionWord(a.action)])}
          today={today}
        />

        <div className="audit-count">
          {log.total === 0
            ? null
            : <>Showing {from + 1}–{Math.min(from + PER_PAGE, log.total)} of {log.total.toLocaleString("en-CA")} {noun}{log.total === 1 ? "" : "s"}</>}
          {isFiltered(f) && <Link className="link-green" href="/audit">Clear filters</Link>}
        </div>

        {log.rows.length === 0 ? (
          <div className="card">
            <div className="empty">
              {isFiltered(f)
                ? "Nothing matches these filters. Widen the dates or clear a filter."
                : "Changes appear here as soon as anyone adds, edits or deletes something."}
            </div>
          </div>
        ) : (
          days.map((g) => (
            <section className="day-group" key={g.d}>
              <div className={"day-head" + (g.d === today ? " is-today" : "")}>
                <span className="day-name">{dayTitle(g.d, today)}</span>
                <span className="day-meta">
                  {g.d === today || g.d === addDays(today, -1) ? `${longDay(g.d)}, ` : ""}
                  {g.rows.length} {noun}{g.rows.length === 1 ? "" : "s"}{g.rows.length === PER_PAGE ? " on this page" : ""}
                </span>
              </div>
              <ol className="audit-list">
                {g.rows.map((r) => (
                  <li className="audit-row" key={r.key}>
                    <span className="audit-time">{r.time}</span>
                    <span className={"owner-dot" + (r.userId === user.id ? " me" : r.userId ? "" : " none")} aria-hidden="true">
                      {r.userId ? initials(r.who) : r.entity === "signin" ? "?" : "S"}
                    </span>
                    <div className="audit-main">
                      <div className="audit-text">
                        <strong>{r.who}</strong>{" "}
                        {r.href ? <Link href={r.href}>{r.summary}</Link> : r.summary}
                      </div>
                      <div className="audit-meta">
                        {r.area}
                        {r.detail ? <span className="audit-detail">{r.detail}</span> : null}
                      </div>
                    </div>
                    <span className={"status tone-" + r.tone} title={r.when}><i />{r.actionWord}</span>
                  </li>
                ))}
              </ol>
            </section>
          ))
        )}

        {pages > 1 && (
          <nav className="audit-pager" aria-label="Pages">
            {f.page > 1
              ? <Link className="btn btn-ghost btn-sm" href={`/audit?${auditQuery(f, { page: f.page - 1 })}`}>Newer</Link>
              : <span className="btn btn-ghost btn-sm" aria-disabled="true">Newer</span>}
            <span className="muted">Page {f.page} of {pages}</span>
            {f.page < pages
              ? <Link className="btn btn-ghost btn-sm" href={`/audit?${auditQuery(f, { page: f.page + 1 })}`}>Older</Link>
              : <span className="btn btn-ghost btn-sm" aria-disabled="true">Older</span>}
          </nav>
        )}
      </div>
    </>
  );
}
