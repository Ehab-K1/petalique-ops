import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import ExpensesClient from "@/components/ExpensesClient";
import { todayISO } from "@/lib/dates";
import { redirect } from "next/navigation";
import { getAppPerms, appCan } from "@/lib/app-perms";
import { firstMedia } from "@/lib/media";

export const dynamic = "force-dynamic";

export default async function ExpensesPage() {
  const user = await requireUser();
  const sql = await db();
  const perms = await getAppPerms(sql);
  if (!appCan(user, "expenses.manage", perms)) redirect("/?denied=expenses");
  const __today = todayISO(); // studio-local date (the database clock is UTC)

  const expenses = await sql`
    SELECT * FROM expenses
    WHERE deleted_at IS NULL
    ORDER BY expense_date DESC, id DESC
    LIMIT 500`;

  const thisMonth = await sql`
    SELECT COALESCE(SUM(amount),0)::numeric AS s, COUNT(*)::int AS c FROM expenses
    WHERE deleted_at IS NULL AND expense_date >= date_trunc('month', ${__today}::date)`;

  const lastMonth = await sql`
    SELECT COALESCE(SUM(amount),0)::numeric AS s FROM expenses
    WHERE deleted_at IS NULL AND expense_date >= date_trunc('month', ${__today}::date) - INTERVAL '1 month'
      AND expense_date < date_trunc('month', ${__today}::date)`;

  const thisYear = await sql`
    SELECT COALESCE(SUM(amount),0)::numeric AS s FROM expenses
    WHERE deleted_at IS NULL AND expense_date >= date_trunc('year', ${__today}::date)`;

  const byCategory = await sql`
    SELECT category, COALESCE(SUM(amount),0)::numeric AS s FROM expenses
    WHERE deleted_at IS NULL AND expense_date >= date_trunc('month', ${__today}::date)
    GROUP BY category ORDER BY s DESC`;

  const revenueThisMonth = await sql`
    SELECT COALESCE(SUM(total),0)::numeric AS s FROM orders
    WHERE deleted_at IS NULL AND status IN ('delivered','picked_up') AND delivery_date >= date_trunc('month', ${__today}::date)`;

  const receipts = await firstMedia(sql, "expense", "receipt");
  const plain = (rows) => JSON.parse(JSON.stringify(rows));

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="page-title">Expenses</div>
        <div className="page-sub">
          Every dollar going out, with its receipt, so profit and HST stay honest.
        </div>
        <ExpensesClient
          expenses={plain(expenses)}
          thisMonth={plain(thisMonth)[0]}
          lastMonth={plain(lastMonth)[0]}
          thisYear={plain(thisYear)[0]}
          byCategory={plain(byCategory)}
          revenueThisMonth={plain(revenueThisMonth)[0]}
          receipts={receipts}
          canDelete={appCan(user, "records.delete", perms)}
        />
      </div>
    </>
  );
}
