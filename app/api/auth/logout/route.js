import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { SESSION_COOKIE } from "@/lib/auth";
import { endSession, LEGACY_COOKIES } from "@/lib/security/sessions.js";

/* Signing out ends this device's session on the server, not just in the browser. */
export async function POST() {
  const store = await cookies();
  const value = store.get(SESSION_COOKIE)?.value;
  if (value) {
    try { await endSession(await db(), value); } catch { /* the cookie is cleared below either way */ }
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { path: "/", maxAge: 0, secure: process.env.NODE_ENV === "production", httpOnly: true, sameSite: "lax" });
  for (const name of LEGACY_COOKIES) if (name !== SESSION_COOKIE) res.cookies.set(name, "", { path: "/", maxAge: 0 });
  return res;
}
