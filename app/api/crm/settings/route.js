import { route, fail } from "@/lib/api";
import { can, isAdmin } from "@/lib/permissions";
import { STAGES } from "@/lib/crm-constants";
import { logActivity } from "@/lib/activity";

/*
 * CRM settings. Managers can tune pipeline probabilities and automation;
 * margin thresholds and staff permissions are owner (admin) only.
 */
export const PATCH = route(async ({ user, sql, crm, body: b }) => {
  if (!can(user, "crm.configure", crm)) fail(403, "Only owners and managers can change CRM settings.");
  const next = { ...crm };
  if (b.probabilities) {
    for (const p of ["b2b", "b2c"]) {
      for (const s of STAGES[p]) {
        const v = Number(b.probabilities?.[p]?.[s.key]);
        if (!isNaN(v)) next.probabilities[p][s.key] = Math.max(0, Math.min(100, Math.round(v)));
      }
    }
  }
  if (b.auto_enroll_webform !== undefined) next.auto_enroll_webform = !!b.auto_enroll_webform;
  if (b.webform_owner_id !== undefined) {
    const id = parseInt(b.webform_owner_id, 10);
    if (Number.isFinite(id)) {
      const [u] = await sql`SELECT id FROM users WHERE id = ${id}`;
      if (!u) fail(400, "That team member doesn't exist.");
      next.webform_owner_id = id;
    } else next.webform_owner_id = null;
  }
  if (b.occasion_reminders !== undefined) next.occasion_reminders = !!b.occasion_reminders;
  if (b.occasion_lead_days !== undefined) next.occasion_lead_days = Math.max(1, Math.min(60, Number(b.occasion_lead_days) || 10));
  if (b.vip_lifetime_value !== undefined) next.vip_lifetime_value = Math.max(0, Number(b.vip_lifetime_value) || 0);

  const adminKeys = ["margin_warning_pct", "target_margin_pct", "staff_view_all", "staff_can_export"];
  if (adminKeys.some((k) => b[k] !== undefined)) {
    if (!isAdmin(user)) fail(403, "Margin thresholds and staff permissions are owner-only.");
    if (b.margin_warning_pct !== undefined) next.margin_warning_pct = Math.max(0, Math.min(95, Number(b.margin_warning_pct) || 0));
    if (b.target_margin_pct !== undefined) next.target_margin_pct = Math.max(1, Math.min(95, Number(b.target_margin_pct) || 55));
    if (b.staff_view_all !== undefined) next.staff_view_all = !!b.staff_view_all;
    if (b.staff_can_export !== undefined) next.staff_can_export = !!b.staff_can_export;
  }
  await sql`INSERT INTO settings (key, value, updated_at) VALUES ('crm', ${JSON.stringify(next)}, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  await logActivity(sql, user, "updated", "settings", null, "updated Sales CRM settings");
  return { ok: true };
});
