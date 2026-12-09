import { NextResponse } from "next/server";
import { db, getBusiness } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { checkNewPassword, hashPassword } from "@/lib/security/passwords.js";
import { endAllSessions } from "@/lib/security/sessions.js";

/*
 * Team & access (admins only).
 *   POST   add a person
 *   PATCH  change name, role, commission; set a temporary password; turn access off/on;
 *          sign out everywhere; reset two-step sign-in
 *   DELETE remove a person (turning access off is usually the better choice)
 * Guard rails: you can't lock yourself out, and the studio always keeps one active admin.
 */

const ROLES = ["admin", "manager", "staff"];
const ROLE_WORD = { admin: "Admin", manager: "Manager", staff: "Staff" };

async function requireAdmin() {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return null;
  return user;
}

const bad = (error, status = 400) => NextResponse.json({ error }, { status });

async function activeAdminsExcept(sql, id) {
  const r = await sql`SELECT COUNT(*)::int AS n FROM users
    WHERE role = 'admin' AND COALESCE(active, true) AND id <> ${id}`;
  return r[0]?.n || 0;
}


export async function POST(request) {
  const admin = await requireAdmin();
  if (!admin) return bad("Only an admin can add people.", 403);
  const b = await request.json().catch(() => ({}));
  const name = String(b.name || "").trim();
  const email = String(b.email || "").toLowerCase().trim();
  const password = String(b.password || "");
  if (!name || !email || !password) return bad("Enter a name, an email and a starting password.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad("That email address doesn't look right.");
  const role = ROLES.includes(b.role) ? b.role : "staff";
  const commission = Math.min(100, Math.max(0, Number(b.commission_pct) || 0));

  const sql = await db();
  const existing = await sql`SELECT id FROM users WHERE email = ${email}`;
  if (existing.length > 0) return bad("Someone on the team already uses that email.", 409);
  // a starting password is temporary: they choose their own at first sign-in
  const problem = await checkNewPassword(password, { email, name, studio: (await getBusiness(sql)).name });
  if (problem) return bad(problem);
  const hash = await hashPassword(password);
  const rows = await sql`INSERT INTO users (email, name, role, password_hash, commission_pct, must_change_password)
    VALUES (${email}, ${name}, ${role}, ${hash}, ${commission}, true) RETURNING id`;
  await logActivity(sql, admin, "created", "user", rows[0].id, `added ${name} (${ROLE_WORD[role]})`, { role });
  return NextResponse.json({ ok: true, id: rows[0].id });
}

export async function PATCH(request) {
  const admin = await requireAdmin();
  if (!admin) return bad("Only an admin can change the team.", 403);
  const b = await request.json().catch(() => ({}));
  const sql = await db();

  // lost phone, staff change, anything odd: end every session but this one
  if (b.signOutAll) {
    const r = await sql`UPDATE sessions SET revoked_at = now(), revoked_reason = 'everyone signed out by an admin'
      WHERE revoked_at IS NULL AND user_id <> ${admin.id} RETURNING user_id`;
    const people = new Set(r.map((x) => x.user_id)).size;
    await logActivity(sql, admin, "updated", "user", null, `signed everyone else out (${people} ${people === 1 ? "person" : "people"})`);
    return NextResponse.json({ ok: true, count: people });
  }

  const id = Number(b.id);
  if (!id) return bad("Missing person.");
  const rows = await sql`SELECT id, name, email, role, COALESCE(active, true) AS active, (totp_enabled_at IS NOT NULL) AS has2fa
    FROM users WHERE id = ${id}`;
  const target = rows[0];
  if (!target) return bad("That person isn't on the team any more.", 404);
  const self = id === Number(admin.id);
  const done = [];

  if (b.role !== undefined && b.role !== target.role) {
    if (!ROLES.includes(b.role)) return bad("Pick admin, manager or staff.");
    if (self) return bad("You can't change your own role — ask another admin.");
    if (target.role === "admin" && (await activeAdminsExcept(sql, id)) === 0) {
      return bad("The studio needs at least one admin. Make someone else an admin first.");
    }
    await sql`UPDATE users SET role = ${b.role} WHERE id = ${id}`;
    done.push(`changed ${target.name}'s role to ${ROLE_WORD[b.role]}`);
  }

  if (b.active !== undefined && Boolean(b.active) !== target.active) {
    if (self) return bad("You can't turn off your own access.");
    if (!b.active && target.role === "admin" && (await activeAdminsExcept(sql, id)) === 0) {
      return bad("This is the last admin. Make someone else an admin before turning this account off.");
    }
    await sql`UPDATE users SET active = ${Boolean(b.active)} WHERE id = ${id}`;
    // turning access off also ends every session straight away
    if (!b.active) await endAllSessions(sql, id, { reason: "access turned off" });
    done.push(b.active ? `turned ${target.name}'s access back on` : `turned off ${target.name}'s access`);
  }

  if (b.commission_pct !== undefined) {
    const pct = Number(b.commission_pct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return bad("Commission is a percentage between 0 and 100.");
    await sql`UPDATE users SET commission_pct = ${Math.round(pct * 100) / 100} WHERE id = ${id}`;
    done.push(`set ${target.name}'s commission to ${Math.round(pct * 100) / 100}%`);
  }

  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (!name) return bad("Enter a name.");
    if (name !== target.name) {
      await sql`UPDATE users SET name = ${name} WHERE id = ${id}`;
      done.push(`renamed ${target.name} to ${name}`);
    }
  }

  if (b.password) {
    if (self) return bad("Change your own password from your account page, where it asks for the current one.");
    const problem = await checkNewPassword(String(b.password), { email: target.email, name: target.name, studio: (await getBusiness(sql)).name });
    if (problem) return bad(problem);
    const hash = await hashPassword(String(b.password));
    // a temporary password: they're signed out everywhere and choose their own at next sign-in
    await sql`UPDATE users SET password_hash = ${hash}, must_change_password = true WHERE id = ${id}`;
    await endAllSessions(sql, id, { reason: "password set by an admin" });
    done.push(`set a temporary password for ${target.name}`);
  }

  if (b.reset2fa) {
    if (self) return bad("Turn your own two-step sign-in off from your account page.");
    await sql`UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0, recovery_codes = '[]'::jsonb WHERE id = ${id}`;
    await endAllSessions(sql, id, { reason: "two-step sign-in reset by an admin" });
    done.push(`reset ${target.name}'s two-step sign-in`);
  }

  if (b.signOut) {
    await endAllSessions(sql, id, { exceptSid: self ? admin.sid : null, reason: self ? "signed out by the person" : "signed out by an admin" });
    done.push(self ? "signed themselves out of their other devices" : `signed ${target.name} out everywhere`);
  }

  if (done.length) {
    await logActivity(sql, admin, "updated", "user", id, done.join("; "));
  }
  return NextResponse.json({ ok: true, changed: done.length });
}

export async function DELETE(request) {
  const admin = await requireAdmin();
  if (!admin) return bad("Only an admin can remove people.", 403);
  const b = await request.json().catch(() => ({}));
  const id = Number(b.id);
  if (!id) return bad("Missing person.");
  if (id === Number(admin.id)) return bad("You can't remove your own account.");
  const sql = await db();
  const rows = await sql`SELECT id, name, role FROM users WHERE id = ${id}`;
  const target = rows[0];
  if (!target) return NextResponse.json({ ok: true });
  if (target.role === "admin" && (await activeAdminsExcept(sql, id)) === 0) {
    return bad("The studio needs at least one admin.");
  }
  await sql`UPDATE orders SET assigned_user_id = NULL WHERE assigned_user_id = ${id}`;
  await endAllSessions(sql, id, { reason: "removed from the team" });
  await sql`DELETE FROM users WHERE id = ${id}`;
  await logActivity(sql, admin, "deleted", "user", id, `removed ${target.name} from the team`);
  return NextResponse.json({ ok: true });
}
