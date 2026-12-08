import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { can } from "@/lib/permissions";
import { loadTasks, loadTargets, loadUsers, plain } from "@/lib/crm-queries";
import Tasks from "@/components/crm/Tasks";

export const dynamic = "force-dynamic";

export default async function TasksPage() {
  const user = await requireUser();
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const [tasks, targets, users] = await Promise.all([loadTasks(sql, user, crm), loadTargets(sql, user, crm), loadUsers(sql)]);
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1200 }}>
        <div className="page-title">Tasks &amp; follow-ups</div>
        <div className="page-sub">Everything that needs doing, in one list — cadence steps, quote chases, renewals, deliveries and occasion reminders. Meetings and deadlines also appear on the Planner.</div>
        <Tasks tasks={plain(tasks)} targets={plain(targets)} users={plain(users)} me={{ id: user.id }} canAssign={can(user, "crm.reassign", crm)} />
      </div>
    </>
  );
}
