/*
 * Studio-wide permissions (orders, money, reports, admin). The Sales CRM keeps
 * its own switches in lib/permissions.js. Admins can always do everything;
 * the owner tunes managers and staff in Settings → Roles & permissions.
 */
export const APP_PERMS = [
  ["reports.sales", "Sales, customer and operations reports", "Revenue by product, source and occasion; repeat customers; busy days and stem use."],
  ["reports.finance", "Money reports", "Profit & loss, HST return figures, cash flow and receivables."],
  ["reports.team", "Team performance and commission", "Every person's sales, follow-ups and commission owed."],
  ["expenses.manage", "Expenses and receipts", "See, add and edit expenses and their receipt photos."],
  ["records.delete", "Delete records", "Move orders, invoices, payments, expenses and customers to the trash."],
  ["data.export", "Download exports", "CSV downloads from reports and the audit log."],
  ["audit.view", "Audit log", "The full history of who changed what."],
];

export const DEFAULT_APP_PERMS = {
  manager: {
    "reports.sales": true, "reports.finance": true, "reports.team": true, "expenses.manage": true,
    "records.delete": true, "data.export": true, "audit.view": true,
  },
  staff: {
    "reports.sales": true, "reports.finance": false, "reports.team": false, "expenses.manage": true,
    "records.delete": true, "data.export": false, "audit.view": false,
  },
};

export function mergePerms(stored) {
  const out = { manager: { ...DEFAULT_APP_PERMS.manager }, staff: { ...DEFAULT_APP_PERMS.staff } };
  for (const role of ["manager", "staff"]) {
    const src = stored?.[role] || {};
    for (const [key] of APP_PERMS) if (typeof src[key] === "boolean") out[role][key] = src[key];
  }
  return out;
}

export async function getAppPerms(sql) {
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'permissions'`;
    return mergePerms(rows[0]?.value);
  } catch {
    return mergePerms(null);
  }
}

/* One role's switches as { key: true/false }; admins get every key. Attached to the
   signed-in user (user.perms) so pages and the sidebar can check without a query. */
export function permsFor(role, stored) {
  const table = mergePerms(stored);
  const out = {};
  for (const [key] of APP_PERMS) {
    out[key] = role === "admin" ? true : !!table[role === "manager" ? "manager" : "staff"][key];
  }
  return out;
}

/* Server-side check for API routes: uses the switches already on the user when present. */
export async function userCan(sql, user, perm) {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (user.perms && perm in user.perms) return !!user.perms[perm];
  return appCan(user, perm, await getAppPerms(sql));
}

export function appCan(user, perm, perms) {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (!perms && user.perms && perm in user.perms) return !!user.perms[perm];
  const table = perms || DEFAULT_APP_PERMS;
  const role = user.role === "manager" ? "manager" : "staff";
  return !!table[role]?.[perm];
}
