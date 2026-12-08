import { route, fail, int, num, oneOf } from "@/lib/api";
import { can } from "@/lib/permissions";
import { GOAL_METRICS } from "@/lib/metrics";
import { logActivity } from "@/lib/activity";

/* Sales & activity targets — owners and managers only. One target per person/metric/period/pipeline. */
export const POST = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.targets", crm)) fail(403, "Only owners and managers can set targets.");
  const target = num(b.target);
  if (target == null || target < 0) fail(400, "Enter a target of 0 or more.");
  const metric = oneOf(b.metric, GOAL_METRICS.map(([k]) => k), null);
  if (!metric) fail(400, "Unknown metric.");
  const period = oneOf(b.period, ["daily", "weekly", "monthly", "quarterly", "yearly"], "monthly");
  const pipeline = oneOf(b.pipeline, ["all", "b2b", "b2c"], "all");
  const uid = int(b.user_id);
  await sql`INSERT INTO sales_goals (user_id, period, metric, pipeline, target, created_by, updated_at)
    VALUES (${uid}, ${period}, ${metric}, ${pipeline}, ${target}, ${user.id}, now())
    ON CONFLICT (COALESCE(user_id, 0), period, metric, pipeline) DO UPDATE SET target = EXCLUDED.target, updated_at = now()`;
  await logActivity(sql, user, "target", "settings", null, `set ${period} ${metric.replace(/_/g, " ")} target to ${target}`);
  return { ok: true };
});

export const DELETE = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.targets", crm)) fail(403, "Only owners and managers can remove targets.");
  await sql`DELETE FROM sales_goals WHERE id = ${int(b.id)}`;
  return { ok: true };
});
