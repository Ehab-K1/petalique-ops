import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import InventoryClient from "@/components/InventoryClient";
import { firstMedia } from "@/lib/media";

export const dynamic = "force-dynamic";

export default async function InventoryPage() {
  const user = await requireUser();
  const sql = await db();

  const batches = await sql`
    SELECT * FROM inventory_batches
    ORDER BY (status = 'available') DESC, intake_date ASC, id DESC
    LIMIT 300`;

  const openOrders = await sql`
    SELECT id, customer_name, delivery_date FROM orders
    WHERE status NOT IN ('delivered','picked_up','cancelled') AND deleted_at IS NULL
    ORDER BY delivery_date ASC`;

  const photos = await firstMedia(sql, "inventory", "intake");
  const plain = (rows) => JSON.parse(JSON.stringify(rows));

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="page-title">Inventory</div>
        <div className="page-sub">
          Log intake, watch freshness, and assign stems to orders.
        </div>
        <InventoryClient batches={plain(batches)} openOrders={plain(openOrders)} photos={photos}
          canDelete={user.perms?.["records.delete"] !== false} />
      </div>
    </>
  );
}
