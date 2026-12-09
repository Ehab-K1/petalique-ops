/*
 * For when the only admin has forgotten their password: prints a temporary
 * password and the SQL that sets it, to paste into Neon → SQL Editor. The app
 * asks for a new password at the next sign-in, and two-step sign-in still applies.
 *
 *   node scripts/temp-password-sql.mjs owner@example.com
 */
import crypto from "crypto";
import bcrypt from "bcryptjs";

const email = String(process.argv[2] || "").trim().toLowerCase();
if (!/^[^@\s']+@[^@\s']+\.[^@\s']+$/.test(email)) {
  console.error("Usage: node scripts/temp-password-sql.mjs you@example.com");
  process.exit(1);
}
const temp = Array.from({ length: 4 }, () => crypto.randomBytes(3).toString("hex")).join("-");
const hash = bcrypt.hashSync(temp, 12);

console.log(`Temporary password for ${email}:\n\n  ${temp}\n`);
console.log("Paste this into Neon → SQL Editor and run it:\n");
console.log(`UPDATE users SET password_hash = '${hash}', must_change_password = true, password_changed_at = now()
  WHERE lower(email) = '${email}';
UPDATE sessions SET revoked_at = now(), revoked_reason = 'password reset in the database'
  WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE lower(email) = '${email}');
`);
