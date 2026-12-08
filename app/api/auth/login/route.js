import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { makeSessionValue, SESSION_COOKIE } from "@/lib/auth";

const WINDOW_MIN = 15;
const MAX_FAILS = 8;

function clientInfo(request) {
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || request.headers.get("x-real-ip") || "";
  const ua = (request.headers.get("user-agent") || "").slice(0, 300);
  return { ip: ip.slice(0, 64), ua };
}

async function record(sql, { userId = null, email, ok, reason, ip, ua }) {
  try {
    await sql`INSERT INTO auth_events (user_id, email, ok, reason, ip, user_agent)
      VALUES (${userId}, ${email}, ${ok}, ${reason}, ${ip}, ${ua})`;
  } catch { /* sign-in must never fail because the log couldn't be written */ }
}

export async function POST(request) {
  try {
    const { email: rawEmail, password } = await request.json();
    if (!rawEmail || !password) {
      return NextResponse.json({ error: "Enter your email and password." }, { status: 400 });
    }
    const email = String(rawEmail).toLowerCase().trim();
    const { ip, ua } = clientInfo(request);
    const sql = await db();

    // slow down password guessing: too many misses for one email locks it for a while
    let fails = 0;
    try {
      const r = await sql`SELECT COUNT(*)::int AS n FROM auth_events
        WHERE email = ${email} AND ok = false AND created_at > now() - make_interval(mins => ${WINDOW_MIN})`;
      fails = r[0]?.n || 0;
    } catch { /* table not there yet */ }
    if (fails >= MAX_FAILS) {
      await record(sql, { email, ok: false, reason: "locked", ip, ua });
      return NextResponse.json({ error: `Too many attempts for this email. Wait ${WINDOW_MIN} minutes, then try again.` }, { status: 429 });
    }

    let rows;
    try {
      rows = await sql`SELECT id, password_hash, active, session_epoch FROM users WHERE email = ${email}`;
    } catch (err) {
      if (err?.code !== "42703") throw err;
      rows = await sql`SELECT id, password_hash FROM users WHERE email = ${email}`;
    }
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      await record(sql, { userId: user?.id || null, email, ok: false, reason: "wrong password", ip, ua });
      return NextResponse.json({ error: "That email and password don't match. Check both and try again." }, { status: 401 });
    }
    if (user.active === false) {
      await record(sql, { userId: user.id, email, ok: false, reason: "deactivated", ip, ua });
      return NextResponse.json({ error: "This account has been turned off. Ask the studio owner to turn it back on." }, { status: 403 });
    }
    await record(sql, { userId: user.id, email, ok: true, reason: "", ip, ua });
    try { await sql`UPDATE users SET last_login_at = now() WHERE id = ${user.id}`; } catch { /* pre-v5 */ }

    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, makeSessionValue(user.id, 30, Number(user.session_epoch) || 0), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 86400,
    });
    return res;
  } catch (err) {
    console.error("login error", err);
    return NextResponse.json({ error: "Sign-in isn't working right now. Try again in a minute." }, { status: 500 });
  }
}
