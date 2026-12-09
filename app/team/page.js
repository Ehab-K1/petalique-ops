import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { redirect } from "next/navigation";
import TeamClient from "@/components/admin/TeamClient";
import { resolvePeriod } from "@/lib/periods";
import { teamReport } from "@/lib/studio-reports";
import { timeAgo, stamp, deviceLabel } from "@/lib/when";
import { shortDate } from "@/lib/dates";
import { getSecurity, requires2fa } from "@/lib/security/policy.js";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const user = await requireUser();
  if (user.role !== "admin") redirect("/");
  const sql = await db();
  const P = resolvePeriod({ range: "month" });

  const [people, month, events, week, policy] = await Promise.all([
    sql`SELECT u.id, u.email, u.name, u.role, COALESCE(u.active, true) AS active,
          (u.totp_enabled_at IS NOT NULL) AS has2fa, u.must_change_password,
          COALESCE(u.commission_pct, 0)::float8 AS commission_pct, u.last_login_at, u.created_at,
          (SELECT COUNT(*)::int FROM orders o WHERE o.assigned_user_id = u.id AND o.deleted_at IS NULL
             AND o.status NOT IN ('delivered','picked_up','cancelled')) AS open_orders,
          (SELECT COUNT(*)::int FROM auth_events e WHERE e.user_id = u.id AND NOT e.ok
             AND e.created_at > now() - interval '7 days') AS failed_7d,
          (SELECT e.user_agent FROM auth_events e WHERE e.user_id = u.id AND e.ok
             ORDER BY e.created_at DESC LIMIT 1) AS last_ua
        FROM users u
        ORDER BY COALESCE(u.active, true) DESC, u.created_at ASC`,
    teamReport(sql, P),
    sql`SELECT e.id, e.user_id, e.email, e.ok, e.reason, e.ip, e.user_agent, e.created_at, u.name
        FROM auth_events e LEFT JOIN users u ON u.id = e.user_id
        ORDER BY e.created_at DESC, e.id DESC LIMIT 80`,
    sql`SELECT COUNT(*) FILTER (WHERE ok)::int AS ok,
          COUNT(*) FILTER (WHERE NOT ok)::int AS failed,
          COUNT(DISTINCT user_id) FILTER (WHERE ok)::int AS people
        FROM auth_events WHERE created_at > now() - interval '7 days'`,
    getSecurity(sql),
  ]);

  const stats = Object.fromEntries(month.people.map((p) => [p.id, p]));
  const now = Date.now();
  const rows = people.map((u) => {
    const s = stats[u.id] || {};
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      active: u.active,
      commissionPct: Number(u.commission_pct) || 0,
      lastSeen: u.last_login_at ? timeAgo(u.last_login_at, now) : "",
      lastSeenFull: u.last_login_at ? stamp(u.last_login_at) : "",
      device: deviceLabel(u.last_ua),
      joined: shortDate(u.created_at),
      openOrders: u.open_orders,
      has2fa: !!u.has2fa,
      needs2fa: requires2fa(u.role, policy),
      tempPassword: !!u.must_change_password,
      failed7: u.failed_7d,
      sales: s.sales || 0,
      orders: s.orders || 0,
      commission: s.commission || 0,
      touches: s.touches || 0,
      tasksDone: s.tasksDone || 0,
    };
  });

  const signIns = events.map((e) => ({
    id: e.id,
    who: e.name || e.email || "Unknown",
    email: e.email,
    known: !!e.user_id,
    ok: e.ok,
    reason: e.reason || "",
    device: deviceLabel(e.user_agent),
    changing: e.reason === "wrong current password",
    code: e.reason === "wrong code",
    ip: e.ip || "",
    when: timeAgo(e.created_at, now),
    whenFull: stamp(e.created_at),
  }));

  const w = week[0] || { ok: 0, failed: 0, people: 0 };
  const delivered = month.people.reduce((sum, p) => sum + p.sales, 0);
  const summary = {
    active: rows.filter((r) => r.active).length,
    total: rows.length,
    signedIn: w.people,
    signIns: w.ok,
    failed: w.failed,
    commission: month.commissionTotal,
    delivered,
    monthLabel: P.label,
  };

  return (
    <>
      <Nav user={user} />
      <div className="page admin-page">
        <TeamClient people={rows} signIns={signIns} summary={summary} me={user.id} />
      </div>
    </>
  );
}
