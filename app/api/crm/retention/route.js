import { route, fail, str, oneOf } from "@/lib/api";
import { todayISO, addBusinessDays } from "@/lib/dates";
import { logActivity } from "@/lib/activity";

/*
 * Turn a retention list into follow-up tasks. One task per customer per list
 * per month (dedupe key), and opted-out customers are always skipped.
 */
export const POST = route(async ({ user, sql, body: b }) => {
  const ids = (Array.isArray(b.customer_ids) ? b.customer_ids : []).map((x) => parseInt(x, 10)).filter(Number.isFinite).slice(0, 500);
  if (!ids.length) fail(400, "Pick at least one customer.");
  const list = oneOf(b.list, ["lapsed", "vip", "occasions", "valentines", "mothers_day", "nurture"], "lapsed");
  const title = str(b.title, 160) || "Re-engagement follow-up";
  const month = todayISO().slice(0, 7);
  const due = addBusinessDays(todayISO(), 1);
  const rows = await sql`INSERT INTO tasks (title, type, due_date, priority, assignee_id, customer_id, dedupe_key, created_by)
    SELECT ${title} || ' — ' || c.name, 'occasion', ${due}::date, 'medium', COALESCE(c.owner_id, ${user.id}), c.id,
           ${"ret:" + list + ":"} || c.id || ':' || ${month}, ${user.id}
    FROM customers c
    WHERE c.id = ANY(${ids}::int[]) AND c.deleted_at IS NULL AND COALESCE(c.consent_type,'none') <> 'unsubscribed'
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING id`;
  await logActivity(sql, user, "retention", "customer", null, `created ${rows.length} ${list.replace("_", " ")} follow-ups`);
  return { ok: true, created: rows.length, skipped: ids.length - rows.length };
});
