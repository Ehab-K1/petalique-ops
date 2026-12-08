/*
 * Role-based permissions for the Sales CRM, enforced on the server.
 *
 * Roles: admin (owner), manager, staff. Admin-only items stay admin-only;
 * managers run the sales floor; staff work their own book, plus whatever the
 * owner switches on in Settings → Sales CRM.
 */

const MANAGER_PERMS = new Set([
  "crm.view_all", "crm.configure", "crm.targets", "crm.contracts", "crm.pricing",
  "crm.export", "crm.team", "crm.import", "crm.reassign",
]);

export function isAdmin(user) {
  return user?.role === "admin";
}
export function isManager(user) {
  return user?.role === "admin" || user?.role === "manager";
}

export function can(user, perm, crm = {}) {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (perm === "crm.settings_financial" || perm === "crm.permissions") return false; // admin only
  if (user.role === "manager") return MANAGER_PERMS.has(perm);
  // staff
  if (perm === "crm.view_all") return !!crm.staff_view_all;
  if (perm === "crm.export") return !!crm.staff_can_export;
  if (perm === "crm.import") return true;
  return false;
}

/* For list queries: null = no restriction, otherwise only this owner's (or unassigned) records. */
export function ownerScope(user, crm) {
  return can(user, "crm.view_all", crm) ? null : user.id;
}

/* Single-record check used before every read/write of a CRM record. */
export function canTouch(user, crm, record, ownerField = "owner_id") {
  if (!record) return false;
  if (can(user, "crm.view_all", crm)) return true;
  const owner = record[ownerField];
  return owner == null || Number(owner) === Number(user.id) || Number(record.assignee_id) === Number(user.id);
}
