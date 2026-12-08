import Nav from "@/components/Nav";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { can } from "@/lib/permissions";
import { plain, loadTasks } from "@/lib/crm-queries";
import { teamMetrics, resolveRange, GOAL_METRICS } from "@/lib/metrics";
import { SalesSubNav } from "@/components/crm/kit";
import SalesFilters from "@/components/crm/SalesFilters";
import Team from "@/components/crm/Team";

export const dynamic = "force-dynamic";

export default async function TeamPage({ searchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const manager = can(user, "crm.team", crm);
  const range = resolveRange(sp);
  const goalPeriod = range.period === "custom" ? "monthly" : range.period;
  const memberId = manager ? (parseInt(sp?.member, 10) || null) : user.id;
  const [rows, goals, allGoals] = await Promise.all([
    teamMetrics(sql, range),
    sql`SELECT * FROM sales_goals WHERE period = ${goalPeriod} AND pipeline = 'all'`,
    manager ? sql`SELECT g.*, u.name AS user_name FROM sales_goals g LEFT JOIN users u ON u.id = g.user_id ORDER BY g.period, u.name NULLS FIRST, g.metric` : [],
  ]);
  let personal = null;
  if (memberId) {
    const [leads, opps, tasks] = await Promise.all([
      sql`SELECT (SELECT COUNT(*)::int FROM accounts WHERE owner_id = ${memberId} AND deleted_at IS NULL AND archived_at IS NULL)
               + (SELECT COUNT(*)::int FROM contacts WHERE owner_id = ${memberId} AND kind = 'b2c' AND deleted_at IS NULL AND archived_at IS NULL) AS n`,
      sql`SELECT id, title, pipeline, stage, value, next_follow_up, next_action FROM opportunities
          WHERE owner_id = ${memberId} AND status = 'open' AND deleted_at IS NULL ORDER BY next_follow_up NULLS LAST LIMIT 30`,
      loadTasks(sql, { ...user, id: memberId, role: "staff" }, { ...crm, staff_view_all: false }, { assignee: memberId, includeDoneDays: 0 }),
    ]);
    personal = { leads: leads[0].n, opps, tasks: tasks.filter((t) => t.status === "open").slice(0, 25) };
  }
  const users = await sql`SELECT id, name FROM users ORDER BY name`;
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1300 }}>
        <div className="page-title">{manager ? "Team performance & targets" : "My performance"}</div>
        <div className="page-sub">{range.label} — activity and results against {goalPeriod} targets.</div>
        <SalesSubNav canTeam={manager} />
        <Suspense><SalesFilters users={[]} showPipeline={false} showOwner={false} showSource={false} showCategory={false} /></Suspense>
        <Team rows={plain(manager ? rows : rows.filter((r) => r.id === user.id))} goals={plain(goals)} allGoals={plain(allGoals)}
          metrics={GOAL_METRICS} users={plain(users)} manager={manager} memberId={memberId} personal={plain(personal)}
          goalPeriod={goalPeriod} />
      </div>
    </>
  );
}
