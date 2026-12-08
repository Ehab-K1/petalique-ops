import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings, getBusiness } from "@/lib/db";
import { can, ownerScope } from "@/lib/permissions";
import { loadUsers, plain } from "@/lib/crm-queries";
import { poTotals } from "@/lib/pricing";
import Contracts from "@/components/crm/Contracts";
import { todayISO } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function ContractsPage() {
  const user = await requireUser();
  const sql = await db();
  const __today = todayISO(); // studio-local date (the database clock is UTC)
  const crm = await getCrmSettings(sql);
  const scope = ownerScope(user, crm);
  const [contracts, pos, accounts, opps, users, business, agreements] = await Promise.all([
    sql`SELECT c.*, a.name AS account_name, u.name AS manager_name,
          (SELECT COUNT(*)::int FROM purchase_orders p WHERE p.contract_id = c.id AND p.deleted_at IS NULL) AS po_count
        FROM contracts c JOIN accounts a ON a.id = c.account_id LEFT JOIN users u ON u.id = c.manager_id
        WHERE c.deleted_at IS NULL AND (${scope}::int IS NULL OR a.owner_id = ${scope}::int OR a.owner_id IS NULL OR c.manager_id = ${scope}::int)
        ORDER BY (c.status IN ('active','renewal_due')) DESC, COALESCE(c.renewal_date, c.end_date) ASC NULLS LAST`,
    sql`SELECT p.*, a.name AS account_name, o.payment_status, o.status AS order_status, i.number AS invoice_number
        FROM purchase_orders p JOIN accounts a ON a.id = p.account_id
        LEFT JOIN orders o ON o.id = p.order_id LEFT JOIN invoices i ON i.id = p.invoice_id
        WHERE p.deleted_at IS NULL AND (${scope}::int IS NULL OR a.owner_id = ${scope}::int OR a.owner_id IS NULL)
        ORDER BY p.fulfilment_date DESC NULLS LAST LIMIT 500`,
    sql`SELECT id, name, owner_id FROM accounts WHERE deleted_at IS NULL AND archived_at IS NULL
        AND (${scope}::int IS NULL OR owner_id = ${scope}::int OR owner_id IS NULL) ORDER BY name`,
    sql`SELECT id, title, account_id FROM opportunities WHERE deleted_at IS NULL AND pipeline = 'b2b' AND status IN ('open','won') ORDER BY updated_at DESC LIMIT 300`,
    loadUsers(sql), getBusiness(sql),
    sql`SELECT account_id, product, unit_price, discount_pct, min_qty FROM pricing_agreements WHERE deleted_at IS NULL AND (valid_to IS NULL OR valid_to >= ${__today}::date)`,
  ]);
  const posWithTotals = pos.map((p) => ({ ...p, totals: poTotals(p) }));
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1240 }}>
        <div className="page-title">Contracts &amp; purchase orders</div>
        <div className="page-sub">Standing agreements with venues, hotels, offices and retailers — and every PO they send, from review to order, invoice and payment.</div>
        <Contracts contracts={plain(contracts)} pos={plain(posWithTotals)} accounts={plain(accounts)} opps={plain(opps)}
          users={plain(users)} agreements={plain(agreements)} taxRate={Number(business.tax_rate) || 13}
          canEdit={can(user, "crm.contracts", crm)} />
      </div>
    </>
  );
}
