import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { ownerScope } from "@/lib/permissions";
import { loadTargets, loadUsers, plain } from "@/lib/crm-queries";
import Activities from "@/components/crm/Activities";

export const dynamic = "force-dynamic";

export default async function ActivitiesPage({ searchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const days = [7, 30, 90, 365].includes(Number(sp?.days)) ? Number(sp.days) : 30;
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const scope = ownerScope(user, crm);
  const [acts, targets, users] = await Promise.all([
    sql`SELECT s.*, u.name AS owner_name, o.title AS opp_title, o.pipeline,
          COALESCE(o.title, c.name, a.name, cu.name) AS related_label
        FROM sales_activities s
        LEFT JOIN users u ON u.id = s.owner_id
        LEFT JOIN opportunities o ON o.id = s.opportunity_id
        LEFT JOIN contacts c ON c.id = s.contact_id
        LEFT JOIN accounts a ON a.id = s.account_id
        LEFT JOIN customers cu ON cu.id = s.customer_id
        WHERE s.deleted_at IS NULL AND s.occurred_at >= now() - (${days} || ' days')::interval
          AND (${scope}::int IS NULL OR s.owner_id = ${scope}::int)
        ORDER BY s.occurred_at DESC LIMIT 1000`,
    loadTargets(sql, user, crm),
    loadUsers(sql),
  ]);
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1200 }}>
        <div className="page-title">Outreach &amp; activities</div>
        <div className="page-sub">Every call, voicemail, DM, email, meeting and sample drop — logged in seconds, with the next follow-up scheduled from the same screen.</div>
        <Activities acts={plain(acts)} targets={plain(targets)} users={plain(users)} me={{ id: user.id }} days={days} />
      </div>
    </>
  );
}
