import Link from "next/link";
import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { can } from "@/lib/permissions";
import { loadPipeline, loadUsers, plain } from "@/lib/crm-queries";
import Pipeline from "@/components/crm/Pipeline";

export default async function PipelinePage({ pipeline }) {
  const user = await requireUser();
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const [opps, users] = await Promise.all([loadPipeline(sql, user, crm, pipeline), loadUsers(sql)]);
  const isB2B = pipeline === "b2b";
  return (
    <>
      <Nav user={user} />
      <div className="page page-wide">
        <div className="page-head">
          <div>
            <div className="page-title">{isB2B ? "B2B pipeline" : "B2C pipeline"}</div>
            <div className="page-sub">
              {isB2B
                ? "Planners, venues, hotels, offices and retailers — first call to standing order."
                : "Weddings, events and occasions — inquiry to deposit. Web-form requests land here on their own."}
            </div>
          </div>
          <div className="detail-actions">
            <Link className="btn btn-sm" href={`/crm/leads?new=${pipeline}`}>New {isB2B ? "prospect" : "lead"}</Link>
            <Link className="btn btn-ghost btn-sm" href="/crm/leads/import">Import CSV</Link>
          </div>
        </div>
        <Pipeline pipeline={pipeline} opps={plain(opps)} users={plain(users)}
          probabilities={crm.probabilities[pipeline]} me={{ id: user.id, name: user.name }}
          canReassign={can(user, "crm.reassign", crm)} />
      </div>
    </>
  );
}
