import Nav from "@/components/Nav";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings, getBusiness, invoiceTotals } from "@/lib/db";
import { canTouch, can } from "@/lib/permissions";
import { loadUsers, loadTimeline, loadAudit, loadTasksFor, loadCustomerMoney, plain } from "@/lib/crm-queries";
import Profile from "@/components/crm/Profile";

export const dynamic = "force-dynamic";

export default async function AccountPage({ params }) {
  const user = await requireUser();
  const { id: raw } = await params;
  const id = parseInt(raw, 10);
  if (!Number.isFinite(id)) notFound();
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const [account] = await sql`SELECT a.*, u.name AS owner_name FROM accounts a LEFT JOIN users u ON u.id = a.owner_id WHERE a.id = ${id}`;
  if (!account) notFound();
  if (account.deleted_at || !canTouch(user, crm, account)) {
    return (<><Nav user={user} /><div className="page"><div className="card empty">
      {account.deleted_at ? "This business is in the trash." : "This account belongs to another team member."} <Link className="link-green" href="/crm/leads">Back to leads</Link></div></div></>);
  }
  const contacts = await sql`SELECT * FROM contacts WHERE account_id = ${id} AND deleted_at IS NULL ORDER BY is_primary DESC, is_decision_maker DESC, id`;
  const opps = await sql`SELECT o.*, u.name AS owner_name FROM opportunities o LEFT JOIN users u ON u.id = o.owner_id
    WHERE o.account_id = ${id} AND o.deleted_at IS NULL ORDER BY o.created_at DESC`;
  const customerIds = [account.customer_id, ...contacts.map((c) => c.customer_id)].filter(Boolean);
  const [tasks, activities, audit, money, contracts, pos, agreements, users, business] = await Promise.all([
    loadTasksFor(sql, { opportunityIds: opps.map((o) => o.id), accountId: id }),
    loadTimeline(sql, { opportunityIds: opps.map((o) => o.id), accountId: id }),
    loadAudit(sql, [["account", id], ...opps.map((o) => ["opportunity", o.id]), ...contacts.map((c) => ["contact", c.id])]),
    loadCustomerMoney(sql, [...new Set(customerIds)]),
    sql`SELECT * FROM contracts WHERE account_id = ${id} AND deleted_at IS NULL ORDER BY start_date DESC NULLS LAST`,
    sql`SELECT * FROM purchase_orders WHERE account_id = ${id} AND deleted_at IS NULL ORDER BY fulfilment_date DESC NULLS LAST LIMIT 30`,
    sql`SELECT * FROM pricing_agreements WHERE account_id = ${id} AND deleted_at IS NULL ORDER BY product`,
    loadUsers(sql), getBusiness(sql),
  ]);
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1240 }}>
        <Profile kind="account" record={plain(account)} contacts={plain(contacts)} opps={plain(opps)} tasks={plain(tasks)}
          activities={plain(activities)} audit={plain(audit)}
          orders={plain(money.orders)} invoices={plain(money.invoices.map((i) => ({ ...i, total: invoiceTotals(i).total })))} payments={plain(money.payments)}
          contracts={plain(contracts)} pos={plain(pos)} agreements={plain(agreements)}
          users={plain(users)} business={plain(business)} me={{ id: user.id, name: user.name }}
          canReassign={can(user, "crm.reassign", crm)} />
      </div>
    </>
  );
}
