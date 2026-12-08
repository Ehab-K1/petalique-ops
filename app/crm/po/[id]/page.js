import Nav from "@/components/Nav";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings, getBusiness, invoiceTotals } from "@/lib/db";
import { can, canTouch } from "@/lib/permissions";
import { plain } from "@/lib/crm-queries";
import { poTotals } from "@/lib/pricing";
import PODetail from "@/components/crm/PODetail";

export const dynamic = "force-dynamic";

export default async function POPage({ params }) {
  const user = await requireUser();
  const { id: raw } = await params;
  const id = parseInt(raw, 10);
  if (!Number.isFinite(id)) notFound();
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const [po] = await sql`SELECT p.*, a.name AS account_name, a.owner_id, u.name AS approved_by_name
    FROM purchase_orders p JOIN accounts a ON a.id = p.account_id LEFT JOIN users u ON u.id = p.approved_by WHERE p.id = ${id}`;
  if (!po || po.deleted_at) notFound();
  if (!canTouch(user, crm, po)) {
    return (<><Nav user={user} /><div className="page"><div className="card empty">This PO belongs to another team member's account. <Link className="link-green" href="/crm/contracts?tab=pos">Back</Link></div></div></>);
  }
  const d = po.fulfilment_date;
  const [order, invoice, payments, children, sameDay, stock, contract, contracts, opps, agreements, accounts, business] = await Promise.all([
    po.order_id ? sql`SELECT * FROM orders WHERE id = ${po.order_id}` : [],
    po.invoice_id ? sql`SELECT * FROM invoices WHERE id = ${po.invoice_id}` : [],
    po.order_id ? sql`SELECT * FROM payments WHERE deleted_at IS NULL AND (order_id = ${po.order_id} OR invoice_id = ${po.invoice_id || 0}) ORDER BY paid_date` : [],
    sql`SELECT id, fulfilment_date, status, order_id FROM purchase_orders WHERE parent_id = ${po.parent_id || po.id} AND deleted_at IS NULL ORDER BY fulfilment_date`,
    // capacity check: everything else already booked for that day
    sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(total),0)::numeric AS v FROM orders
        WHERE deleted_at IS NULL AND status <> 'cancelled' AND delivery_date = ${d} AND id <> ${po.order_id || 0}`,
    sql`SELECT variety, COALESCE(SUM(quantity),0)::int AS qty FROM inventory_batches WHERE status = 'available' GROUP BY variety ORDER BY variety`,
    po.contract_id ? sql`SELECT * FROM contracts WHERE id = ${po.contract_id}` : [],
    sql`SELECT id, title, account_id FROM contracts WHERE account_id = ${po.account_id} AND deleted_at IS NULL`,
    sql`SELECT id, title, account_id FROM opportunities WHERE account_id = ${po.account_id} AND deleted_at IS NULL`,
    sql`SELECT account_id, product, unit_price, discount_pct, min_qty FROM pricing_agreements WHERE account_id = ${po.account_id} AND deleted_at IS NULL`,
    sql`SELECT id, name FROM accounts WHERE id = ${po.account_id}`,
    getBusiness(sql),
  ]);
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1180 }}>
        <PODetail po={plain(po)} totals={plain(poTotals(po))} order={plain(order[0] || null)}
          invoice={plain(invoice[0] ? { ...invoice[0], total: invoiceTotals(invoice[0]).total } : null)}
          payments={plain(payments)} children={plain(children)} sameDay={plain(sameDay[0])} stock={plain(stock)}
          contract={plain(contract[0] || null)} contracts={plain(contracts)} opps={plain(opps)} agreements={plain(agreements)}
          accounts={plain(accounts)} taxRate={Number(business.tax_rate) || 13}
          canManage={can(user, "crm.contracts", crm)} warnPct={Number(crm.margin_warning_pct)} />
      </div>
    </>
  );
}
