import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { can } from "@/lib/permissions";
import { loadLeads, loadUsers, plain } from "@/lib/crm-queries";
import Leads from "@/components/crm/Leads";

export const dynamic = "force-dynamic";

export default async function LeadsPage({ searchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const archived = sp?.archived === "1";
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const [{ accounts, people }, users] = await Promise.all([loadLeads(sql, user, crm, { archived }), loadUsers(sql)]);
  return (
    <>
      <Nav user={user} />
      <div className="page page-wide" style={{ maxWidth: 1400 }}>
        <div className="page-title">{archived ? "Archived leads" : "Leads & prospects"}</div>
        <div className="page-sub">
          One searchable list of every business you're courting and every person who has asked about flowers.
          Returning customers are linked to their existing customer record, never duplicated.
        </div>
        <Leads accounts={plain(accounts)} people={plain(people)} users={plain(users)}
          me={{ id: user.id }} archived={archived}
          canReassign={can(user, "crm.reassign", crm)} canExport={can(user, "crm.export", crm)} />
      </div>
    </>
  );
}
