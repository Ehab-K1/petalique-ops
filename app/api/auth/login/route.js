import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE } from "@/lib/auth";
import { clientInfo } from "@/lib/security/crypto.js";
import { verifyPassword, needsRehash, hashPassword, isStartingPassword } from "@/lib/security/passwords.js";
import { getSecurity } from "@/lib/security/policy.js";
import { loadUser, recordAttempt, throttled, nextStepResponse, finishSignIn } from "@/lib/security/login-flow.js";
import { logActivity } from "@/lib/activity";

const MISMATCH = "That email and password don't match. Check both and try again.";

/* Step 1 of signing in: email and password. Later steps go to /api/auth/login/step. */
export async function POST(request) {
  try {
    const b = await request.json().catch(() => ({}));
    const email = String(b.email || "").toLowerCase().trim().slice(0, 200);
    const password = String(b.password || "");
    if (!email || !password) return NextResponse.json({ error: "Enter your email and password." }, { status: 400 });
    if (password.length > 256) return NextResponse.json({ error: MISMATCH }, { status: 401 });
    const { ip, ua } = clientInfo(request);
    const sql = await db();

    const limited = await throttled(sql, { email, ip });
    if (limited) {
      await recordAttempt(sql, { email, ok: false, reason: "throttled", ip, ua });
      return NextResponse.json({ error: limited }, { status: 429 });
    }

    let user = await loadUser(sql, { email });
    // same work whether or not the email exists, so timing doesn't reveal who's on the team
    const ok = await verifyPassword(password, user?.password_hash);
    if (!ok) {
      await recordAttempt(sql, { userId: user?.id || null, email, ok: false, reason: "wrong password", ip, ua });
      return NextResponse.json({ error: MISMATCH }, { status: 401 });
    }
    if (!user.active) {
      await recordAttempt(sql, { userId: user.id, email, ok: false, reason: "deactivated", ip, ua });
      return NextResponse.json({ error: "This account has been turned off. Ask the studio owner to turn it back on." }, { status: 403 });
    }
    // older, cheaper hashes are upgraded while we have the password in hand
    if (needsRehash(user.password_hash)) {
      const fresh = await hashPassword(password);
      await sql`UPDATE users SET password_hash = ${fresh} WHERE id = ${user.id}`;
      user = { ...user, password_hash: fresh };
    }
    // break-glass: the owner lost their phone and recovery codes and set RESET_2FA_FOR in Vercel
    const reset = String(process.env.RESET_2FA_FOR || "").toLowerCase().trim();
    if (reset && reset === email && user.totp_enabled_at) {
      await sql`UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0, recovery_codes = '[]'::jsonb WHERE id = ${user.id}`;
      await logActivity(sql, { id: user.id, name: user.name }, "updated", "user", user.id, "had two-step sign-in reset with RESET_2FA_FOR");
      user = { ...user, totp_secret: null, totp_enabled_at: null };
    }

    const policy = await getSecurity(sql);
    const remember = policy.allowRemember && b.remember === true;
    const next = await nextStepResponse(user, policy, { st: isStartingPassword(password) ? 1 : 0, r: remember ? 1 : 0, done: [] });
    if (next) return NextResponse.json(next);

    const session = await finishSignIn(sql, user, { remember, ip, ua });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, session.value, session.options);
    return res;
  } catch (err) {
    console.error("login error", err);
    return NextResponse.json({ error: "Sign-in isn't working right now. Try again in a minute." }, { status: 500 });
  }
}
