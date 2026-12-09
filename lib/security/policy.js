/*
 * The studio's sign-in rules (Settings → Security).
 *   require2fa: "none" | "admins" | "managers" (admins and managers) | "everyone"
 *   allowRemember: whether "Keep me signed in" is offered
 */
export const DEFAULT_SECURITY = { require2fa: "admins", allowRemember: true };
export const REQUIRE_OPTIONS = ["none", "admins", "managers", "everyone"];

export function mergeSecurity(stored) {
  const s = stored && typeof stored === "object" ? stored : {};
  return {
    require2fa: REQUIRE_OPTIONS.includes(s.require2fa) ? s.require2fa : DEFAULT_SECURITY.require2fa,
    allowRemember: s.allowRemember === undefined ? DEFAULT_SECURITY.allowRemember : !!s.allowRemember,
  };
}

export async function getSecurity(sql) {
  try {
    const r = await sql`SELECT value FROM settings WHERE key = 'security'`;
    return mergeSecurity(r[0]?.value);
  } catch {
    return { ...DEFAULT_SECURITY };
  }
}

export function requires2fa(role, policy) {
  const p = policy?.require2fa || DEFAULT_SECURITY.require2fa;
  if (p === "everyone") return true;
  if (p === "managers") return role === "admin" || role === "manager";
  if (p === "admins") return role === "admin";
  return false;
}
