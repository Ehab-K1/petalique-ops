import Nav from "@/components/Nav";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings, getBusiness, invoiceTotals } from "@/lib/db";
import { canTouch, can } from "@/lib/permissions";
import { loadUsers, loadTimeline, loadAudit, plain } from "@/lib/crm-queries";
import OpportunityDetail from "@/components/crm/OpportunityDetail";

export const dynamic = "force-dynamic";

export default async function OpportunityPage({ params }) {
  const user = await requireUser();
  const { id: raw } = await params;
  const id = parseInt(raw, 10);
  if (!Number.isFinite(id)) notFound();
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const [opp] = await sql`SELECT o.*, u.name AS owner_name FROM opportunities o LEFT JOIN users u ON u.id = o.owner_id WHERE o.id = ${id}`;
  if (!opp) notFound();
  if (!canTouch(user, crm, opp) || opp.deleted_at) {
    return (<><Nav user={user} /><div className="page"><div className="card empty">
      {opp.deleted_at ? "This deal is in the trash." : "This deal is assigned to another team member."}{" "}
      <Link className="link-green" href={`/crm/${opp.pipeline}`}>Back to the pipeline</Link></div></div></>);
  }

  const [contact] = opp.contact_id ? await sql`SELECT * FROM contacts WHERE id = ${opp.contact_id}` : [null];
  const [account] = opp.account_id ? await sql`SELECT * FROM accounts WHERE id = ${opp.account_id}` : [null];
  const [customer] = opp.customer_id ? await sql`SELECT id, name, category FROM customers WHERE id = ${opp.customer_id}` : [null];

  const [tasks, activities, audit, history, enrollment, templates, quotes, order, calcs, users, business, contacts] = await Promise.all([
    sql`SELECT t.*, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.opportunity_id = ${id} AND t.deleted_at IS NULL AND t.status IN ('open','paused')
        ORDER BY t.due_date ASC, t.id ASC`,
    loadTimeline(sql, { opportunityIds: [id] }),
    loadAudit(sql, [["opportunity", id]]),
    sql`SELECT h.*, u.name AS user_name FROM stage_history h LEFT JOIN users u ON u.id = h.user_id WHERE opportunity_id = ${id} ORDER BY changed_at ASC`,
    sql`SELECT e.*, t.name AS template_name, t.steps FROM cadence_enrollments e JOIN cadence_templates t ON t.id = e.template_id
        WHERE e.opportunity_id = ${id} ORDER BY e.id DESC LIMIT 1`,
    sql`SELECT id, name, steps, business_days FROM cadence_templates WHERE pipeline = ${opp.pipeline} AND active AND deleted_at IS NULL ORDER BY is_default DESC, name`,
    sql`SELECT i.*, COALESCE((SELECT SUM(amount) FROM payments p WHERE p.invoice_id = i.id AND p.deleted_at IS NULL),0)::numeric AS paid
        FROM invoices i WHERE i.deleted_at IS NULL AND (i.opportunity_id = ${id} OR i.id = ${opp.quote_id || 0}
          OR (${opp.order_id || 0} > 0 AND i.order_id = ${opp.order_id || 0}))
        ORDER BY i.created_at DESC`,
    opp.order_id ? sql`SELECT * FROM orders WHERE id = ${opp.order_id}` : [],
    sql`SELECT * FROM profit_calcs WHERE opportunity_id = ${id} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 5`,
    loadUsers(sql),
    getBusiness(sql),
    opp.account_id ? sql`SELECT id, name, title, email, phone, is_decision_maker FROM contacts WHERE account_id = ${opp.account_id} AND deleted_at IS NULL ORDER BY is_primary DESC, id` : [],
  ]);
  const enrolledTaskRows = enrollment[0]
    ? await sql`SELECT step_index, status, due_date, completed_at FROM tasks WHERE enrollment_id = ${enrollment[0].id} ORDER BY step_index` : [];

  const docs = quotes.map((q) => ({ ...q, total: invoiceTotals(q).total }));
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1240 }}>
        <OpportunityDetail
          opp={plain(opp)} contact={plain(contact)} account={plain(account)} customer={plain(customer)}
          contacts={plain(contacts)} tasks={plain(tasks)} activities={plain(activities)} audit={plain(audit)}
          history={plain(history)} enrollment={plain(enrollment[0] || null)} enrolledTasks={plain(enrolledTaskRows)}
          templates={plain(templates)} docs={plain(docs)} order={plain(order[0] || null)} calcs={plain(calcs)}
          users={plain(users)} business={plain(business)} me={{ id: user.id, name: user.name }}
          probability={Number(crm.probabilities[opp.pipeline]?.[opp.stage] ?? 0)}
          canReassign={can(user, "crm.reassign", crm)} />
      </div>
    </>
  );
}
