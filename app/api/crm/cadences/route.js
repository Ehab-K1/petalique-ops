import { route, fail, int, str, oneOf } from "@/lib/api";
import { can } from "@/lib/permissions";
import { TASK_TYPES } from "@/lib/crm-constants";

function cleanSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps
    .map((s) => ({ day: Math.max(1, Math.min(365, int(s.day) || 1)), type: oneOf(s.type, TASK_TYPES.map(([k]) => k), "call"), title: str(s.title, 160) }))
    .filter((s) => s.title)
    .sort((a, b) => a.day - b.day)
    .slice(0, 30);
}

/* Cadence templates. Editing a template affects future enrolments only. */
export const POST = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.configure", crm)) fail(403, "Only owners and managers can edit cadences.");
  const steps = cleanSteps(b.steps);
  if (!str(b.name) || !steps.length) fail(400, "Give the cadence a name and at least one step.");
  const [t] = await sql`INSERT INTO cadence_templates (name, pipeline, steps, business_days)
    VALUES (${str(b.name, 120)}, ${oneOf(b.pipeline, ["b2b", "b2c"], "b2b")}, ${JSON.stringify(steps)}, ${!!b.business_days}) RETURNING id`;
  return { ok: true, id: t.id };
});

export const PATCH = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.configure", crm)) fail(403, "Only owners and managers can edit cadences.");
  const id = int(b.id);
  if (b.make_default) {
    const [t] = await sql`SELECT pipeline FROM cadence_templates WHERE id = ${id}`;
    if (!t) fail(404, "Not found.");
    await sql`UPDATE cadence_templates SET is_default = (id = ${id}) WHERE pipeline = ${t.pipeline}`;
    return { ok: true };
  }
  if (b.active !== undefined) { await sql`UPDATE cadence_templates SET active = ${!!b.active} WHERE id = ${id}`; return { ok: true }; }
  const steps = cleanSteps(b.steps);
  if (!str(b.name) || !steps.length) fail(400, "Give the cadence a name and at least one step.");
  await sql`UPDATE cadence_templates SET name = ${str(b.name, 120)}, steps = ${JSON.stringify(steps)}, business_days = ${!!b.business_days} WHERE id = ${id}`;
  return { ok: true };
});

export const DELETE = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.configure", crm)) fail(403, "Only owners and managers can edit cadences.");
  await sql`UPDATE cadence_templates SET deleted_at = now(), active = false WHERE id = ${int(b.id)}`;
  return { ok: true };
});
