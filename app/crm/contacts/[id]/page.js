import Nav from "@/components/Nav";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings, getBusiness, invoiceTotals } from "@/lib/db";
import { canTouch, can } from "@/lib/permissions";
import { loadUsers, loadTimeline, loadAudit, loadTasksFor, loadCustomerMoney, plain } from "@/lib/crm-queries";
import Profile from "@/components/crm/Profile";

export const dynamic = "force-dynamic";

export default async function ContactPage({ params }) {
  const user = await requireUser();
  const { id: raw } = await params;
  const id = parseInt(raw, 10);
  if (!Number.isFinite(id)) notFound();
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const [contact] = await sql`SELECT c.*, u.name AS owner_name, a.name AS account_name FROM contacts c
    LEFT JOIN users u ON u.id = c.owner_id LEFT JOIN accounts a ON a.id = c.account_id WHERE c.id = ${id}`;
  if (!contact) notFound();
  if (contact.deleted_at || !canTouch(user, crm, contact)) {
    return (<><Nav user={user} /><div className="page"><div className="card empty">
      {contact.deleted_at ? "This lead is in the trash." : "This lead belongs to another team member."} <Link className="link-green" href="/crm/leads">Back to leads</Link></div></div></>);
  }
  const opps = await sql`SELECT o.*, u.name AS owner_name FROM opportunities o LEFT JOIN users u ON u.id = o.owner_id
    WHERE o.deleted_at IS NULL AND (o.contact_id = ${id} OR (${contact.customer_id || 0} > 0 AND o.customer_id = ${contact.customer_id || 0}))
    ORDER BY o.created_at DESC`;
  const [tasks, activities, audit, money, users, business] = await Promise.all([
    loadTasksFor(sql, { opportunityIds: opps.map((o) => o.id), contactId: id, customerId: contact.customer_id }),
    loadTimeline(sql, { opportunityIds: opps.map((o) => o.id), contactId: id, customerId: contact.customer_id }),
    loadAudit(sql, [["contact", id], ...opps.map((o) => ["opportunity", o.id])]),
    loadCustomerMoney(sql, [contact.customer_id]),
    loadUsers(sql), getBusiness(sql),
  ]);
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1240 }}>
        <Profile kind="contact" record={plain(contact)} contacts={[]} opps={plain(opps)} tasks={plain(tasks)}
          activities={plain(activities)} audit={plain(audit)}
          orders={plain(money.orders)} invoices={plain(money.invoices.map((i) => ({ ...i, total: invoiceTotals(i).total })))} payments={plain(money.payments)}
          contracts={[]} pos={[]} agreements={[]}
          users={plain(users)} business={plain(business)} me={{ id: user.id, name: user.name }}
          canReassign={can(user, "crm.reassign", crm)} />
      </div>
    </>
  );
}
