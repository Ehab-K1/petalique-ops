import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import AccountClient from "@/components/AccountClient";
import { getSecurity, requires2fa } from "@/lib/security/policy.js";
import { listSessions } from "@/lib/security/sessions.js";
import { timeAgo, stamp, deviceLabel } from "@/lib/when";
import { headers } from "next/headers";

export const dynamic = "force-dynamic";

const REASON = {
  "wrong password": "Wrong password",
  "wrong current password": "Wrong password",
  "wrong code": "Wrong two-step code",
  locked: "Locked out",
  throttled: "Blocked: too many attempts",
  deactivated: "Access was off",
  "recovery code": "Signed in with a recovery code",
};

export default async function AccountPage() {
  const user = await requireUser();
  const sql = await db();
  const [rows, policy, sessions, attempts] = await Promise.all([
    sql`SELECT totp_enabled_at, jsonb_array_length(recovery_codes) AS codes_left, password_changed_at, created_at
        FROM users WHERE id = ${user.id}`,
    getSecurity(sql),
    listSessions(sql, user.id),
    sql`SELECT id, ok, reason, ip, user_agent, created_at FROM auth_events
        WHERE (user_id = ${user.id} OR email = ${user.email}) ORDER BY created_at DESC, id DESC LIMIT 12`,
  ]);
  const me = rows[0] || {};
  const now = Date.now();
  // v8: the person's private calendar link
  let calendar = null;
  if (globalThis.__pfSchemaReady8) {
    const [c] = await sql`SELECT calendar_token FROM users WHERE id = ${user.id}`;
    let base = String(process.env.APP_URL || "").replace(/\/+$/, "");
    if (!/^https?:\/\//.test(base)) {
      const h = await headers();
      const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
      base = `${h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https")}://${host}`;
    }
    calendar = { token: c?.calendar_token || "", base };
  }

  return (
    <>
      <Nav user={user} />
      <div className="page admin-page account-page">
        <AccountClient
          calendar={calendar}
          user={{ name: user.name, email: user.email, role: user.role }}
          twoStep={{
            on: !!me.totp_enabled_at,
            since: me.totp_enabled_at ? stamp(me.totp_enabled_at) : "",
            codesLeft: Number(me.codes_left) || 0,
            required: requires2fa(user.role, policy),
          }}
          passwordChanged={me.password_changed_at ? timeAgo(me.password_changed_at, now) : ""}
          sessions={sessions.map((s) => ({
            id: s.id,
            current: s.id === user.sid,
            device: deviceLabel(s.user_agent) || "Unknown device",
            ip: s.ip || "",
            started: stamp(s.created_at),
            seen: timeAgo(s.last_seen_at, now),
            remember: s.remember,
          }))}
          attempts={attempts.map((a) => ({
            id: a.id,
            ok: a.ok,
            what: a.ok ? (a.reason === "recovery code" ? REASON["recovery code"] : "Signed in") : REASON[a.reason] || "Failed",
            device: deviceLabel(a.user_agent),
            ip: a.ip || "",
            when: timeAgo(a.created_at, now),
            full: stamp(a.created_at),
          }))}
        />
      </div>
    </>
  );
}
