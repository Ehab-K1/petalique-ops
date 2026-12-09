import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { permsFor } from "./app-perms";
import { SESSION_COOKIE, readSession, tokenFromCookie } from "./security/sessions.js";

export { SESSION_COOKIE };

/* The signed-in person (with their role's switches), or null.
   Sessions live in the database (lib/security/sessions.js), so signing out,
   turning access off or changing a password takes effect on the next request. */
export async function getSessionUser() {
  const store = await cookies();
  const value = store.get(SESSION_COOKIE)?.value;
  if (!value) return null;
  const sql = await db();
  let r;
  try {
    r = await readSession(sql, value);
  } catch (err) {
    // the sessions table arrives with the v6 update; until then nobody is signed in
    if (err?.code === "42P01" || err?.code === "42703") return null;
    throw err;
  }
  if (!r) return null;
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    has2fa: !!r.has2fa,
    sid: r.sid,
    perms: permsFor(r.role, r.app_perms),
  };
}

/* Cheap check for the live-update poll: is this a cookie we issued? (no database call) */
export async function hasSessionCookie() {
  const store = await cookies();
  return !!tokenFromCookie(store.get(SESSION_COOKIE)?.value);
}

export async function requireUser() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}
