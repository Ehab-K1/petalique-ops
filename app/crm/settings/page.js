import Nav from "@/components/Nav";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { can, isAdmin } from "@/lib/permissions";
import { plain } from "@/lib/crm-queries";
import { SalesSubNav } from "@/components/crm/kit";
import CrmSettings from "@/components/crm/CrmSettings";

export const dynamic = "force-dynamic";

export default async function CrmSettingsPage() {
  const user = await requireUser();
  const sql = await db();
  const crm = await getCrmSettings(sql);
  if (!can(user, "crm.configure", crm)) redirect("/crm");
  const templates = await sql`SELECT * FROM cadence_templates WHERE deleted_at IS NULL ORDER BY pipeline, is_default DESC, name`;
  const users = await sql`SELECT id, name FROM users ORDER BY name`;
  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="page-title">Sales CRM settings</div>
        <div className="page-sub">Stage probabilities for the weighted forecast, outreach cadences, automation and who can see what.</div>
        <SalesSubNav />
        <CrmSettings crm={plain(crm)} templates={plain(templates)} users={plain(users)} isAdmin={isAdmin(user)} />
      </div>
    </>
  );
}
