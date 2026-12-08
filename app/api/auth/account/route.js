import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { getSessionUser, makeSessionValue, SESSION_COOKIE } from "@/lib/auth";
import { logActivity } from "@/lib/activity";

/*
 * Your own account, for anyone signed in:
 *   { action: "password", current, next }  change your password (other devices are signed out)
 *   { action: "signout_others" }           sign out every other phone and computer
 * This device stays signed in: a fresh cookie carries the new session epoch.
 */
const WINDOW_MIN = 15;
const MAX_FAILS = 8;

function keepSignedIn(res, userId, epoch) {
  res.cookies.set(SESSION_COOKIE, makeSessionValue(userId, 30, Number(epoch) || 0), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 86400,
  });
  return res;
}

export async function POST(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in again first." }, { status: 401 });
  const b = await request.json().catch(() => ({}));
  const sql = await db();

  if (b.action === "signout_others") {
    const [r] = await sql`UPDATE users SET session_epoch = session_epoch + 1 WHERE id = ${user.id} RETURNING session_epoch`;
    await logActivity(sql, user, "updated", "user", user.id, "signed out of their other devices");
    return keepSignedIn(NextResponse.json({ ok: true }), user.id, r.session_epoch);
  }

  if (b.action === "password") {
    const next = String(b.next || "");
    if (next.length < 8) return NextResponse.json({ error: "The new password needs at least 8 characters." }, { status: 400 });
    // the same lock as sign-in, so this can't be used to guess a password
    const r = await sql`SELECT COUNT(*)::int AS n FROM auth_events
      WHERE email = ${user.email} AND ok = false AND created_at > now() - make_interval(mins => ${WINDOW_MIN})`;
    if ((r[0]?.n || 0) >= MAX_FAILS) {
      return NextResponse.json({ error: `Too many wrong passwords. Wait ${WINDOW_MIN} minutes, then try again.` }, { status: 429 });
    }
    const [row] = await sql`SELECT password_hash FROM users WHERE id = ${user.id}`;
    if (!row || !(await bcrypt.compare(String(b.current || ""), row.password_hash))) {
      const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || request.headers.get("x-real-ip") || "";
      const ua = (request.headers.get("user-agent") || "").slice(0, 300);
      try {
        await sql`INSERT INTO auth_events (user_id, email, ok, reason, ip, user_agent)
          VALUES (${user.id}, ${user.email}, false, 'wrong current password', ${ip.slice(0, 64)}, ${ua})`;
      } catch { /* logging only */ }
      return NextResponse.json({ error: "Your current password isn't right." }, { status: 400 });
    }
    if (await bcrypt.compare(next, row.password_hash)) {
      return NextResponse.json({ error: "That's the password you already have. Pick a new one." }, { status: 400 });
    }
    const hash = await bcrypt.hash(next, 10);
    const [u] = await sql`UPDATE users SET password_hash = ${hash}, session_epoch = session_epoch + 1
      WHERE id = ${user.id} RETURNING session_epoch`;
    await logActivity(sql, user, "updated", "user", user.id, "changed their password");
    return keepSignedIn(NextResponse.json({ ok: true }), user.id, u.session_epoch);
  }

  return NextResponse.json({ error: "Unknown request." }, { status: 400 });
}
