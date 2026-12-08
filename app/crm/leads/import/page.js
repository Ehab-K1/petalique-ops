import Nav from "@/components/Nav";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadUsers, plain } from "@/lib/crm-queries";
import ImportWizard from "@/components/crm/ImportWizard";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  const user = await requireUser();
  const sql = await db();
  const users = await loadUsers(sql);
  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="crumbs"><Link href="/crm/leads">Leads &amp; prospects</Link><span>›</span><span>Import</span></div>
        <div className="page-title">Import prospects from CSV</div>
        <div className="page-sub">ZoomInfo, Apollo and spreadsheet exports. You'll see every row, every duplicate and every problem before anything is saved.</div>
        <ImportWizard users={plain(users)} me={{ id: user.id }} />
      </div>
    </>
  );
}
