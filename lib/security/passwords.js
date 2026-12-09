/*
 * Password rules, following NIST SP 800-63B rev. 4 (2025):
 *   - at least 15 characters when the password is the only thing protecting the
 *     account, at least 8 when two-step sign-in is on
 *   - no forced mixes of symbols and capitals, no expiry, paste allowed
 *   - refuse passwords known from breaches, common ones, and ones built from
 *     the person's own name or email or the studio's name
 * Hashes use bcrypt at cost 12; older, cheaper hashes are upgraded at sign-in.
 */
import crypto from "crypto";
import bcrypt from "bcryptjs";

export const BCRYPT_COST = 12;
export const MAX_LENGTH = 128;
export const minLength = (has2fa) => (has2fa ? 8 : 15);

// the setup passwords this app has shipped with; anyone still on one is asked to change it
export const STARTING_PASSWORDS = ["PetaliqueAdmin1!"];

/* Weak "base words": a password that is one of these plus digits/symbols is refused. */
const WEAK_BASES = new Set([
  "password", "passw0rd", "passwort", "motdepasse", "contrasena", "letmein", "welcome", "qwerty", "qwertyuiop",
  "asdfghjkl", "zxcvbnm", "iloveyou", "admin", "administrator", "changeme", "secret", "trustno", "monkey",
  "dragon", "sunshine", "princess", "football", "baseball", "hockey", "soccer", "superman", "batman", "starwars",
  "master", "shadow", "michael", "jennifer", "jordan", "charlie", "thomas", "hunter", "ranger", "summer",
  "winter", "spring", "autumn", "flower", "flowers", "florist", "florals", "roses", "tulips", "peonies",
  "bouquet", "wedding", "petalique", "petaliqueflora", "flora", "studio", "toronto", "mississauga", "ontario",
  "canada", "maple", "abc", "abcd", "abcdef", "test", "guest", "user", "login", "default", "access",
]);

/* Whole passwords that are common enough to refuse outright (lower-cased). */
const COMMON = new Set([
  "12345678", "123456789", "1234567890", "12345678910", "123123123", "11111111", "00000000", "87654321",
  "qwerty123", "1q2w3e4r", "1q2w3e4r5t", "1qaz2wsx", "zaq12wsx", "q1w2e3r4", "asdf1234", "abcd1234",
  "abc12345", "a1b2c3d4", "aa123456", "password1", "password12", "password123", "iloveyou1", "welcome1",
  "welcome123", "admin123", "admin1234", "letmein1", "qwertyui", "1qazxsw2", "passw0rd1", "p@ssw0rd",
  "p@ssword", "pa$$word", "baseball1", "football1", "trustno1", "11223344", "12341234", "98765432",
  "correcthorsebatterystaple", "thequickbrownfox", "iloveyouforever", "mypasswordis", "letmeinplease",
]);

function looksSequential(s) {
  const seqs = ["0123456789", "9876543210", "abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjklzxcvbnm"];
  const low = s.toLowerCase();
  return seqs.some((q) => q.includes(low)) || /^(.)\1+$/.test(low) || /^(..?.?)\1+$/.test(low);
}

/* The first problem with a new password, in plain words, or null if it's fine. No network. */
export function passwordProblem(pw, { has2fa = false, email = "", name = "", studio = "" } = {}) {
  const p = String(pw || "");
  const min = minLength(has2fa);
  if ([...p].length < min) {
    return has2fa
      ? `Use at least ${min} characters.`
      : `Use at least ${min} characters. A short phrase is easiest, like "peonies for june weddings".`;
  }
  if (p.length > MAX_LENGTH) return `Keep it under ${MAX_LENGTH} characters.`;
  const low = p.toLowerCase();
  if (COMMON.has(low)) return "That password is one of the most common ones. Pick something only you would think of.";
  if (looksSequential(p)) return "That's a pattern (repeated or in sequence). Pick something less predictable.";
  if (/^[\d\s.\-()+]+$/.test(p)) return "Use some words, not only numbers. Numbers like phone numbers and dates are easy to guess.";
  const bare = low.replace(/[^a-z]/g, "");
  const unit = (bare.match(/^(.+?)\1+$/) || [])[1];
  if (WEAK_BASES.has(bare) || (unit && (WEAK_BASES.has(unit) || unit.length <= 4))) {
    return "That's a common word with numbers or symbols added, which is easy to guess. Try a phrase of a few words.";
  }
  const words = [
    String(email).split("@")[0],
    ...String(name).split(/\s+/),
    ...String(studio).split(/\s+/),
  ].map((w) => w.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "")).filter((w) => w.length >= 4);
  if (words.length) {
    let rest = low.normalize("NFKD").replace(/[^a-z0-9]/g, "");
    let hit = false;
    for (const w of words) {
      if (rest.includes(w)) { hit = true; rest = rest.split(w).join(""); }
    }
    if (hit && rest.replace(/\d/g, "").length < 8) {
      return "Don't build it from your name, your email or the studio's name.";
    }
  }
  return null;
}

/* Is the password in a known breach? Uses Have I Been Pwned's range search: only the first
   5 characters of the password's SHA-1 leave this server. Unknown (null) if it can't be reached. */
export async function breachCount(pw, { timeoutMs = 2500 } = {}) {
  const hash = crypto.createHash("sha1").update(String(pw)).digest("hex").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "studio-ops-password-check" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const text = await res.text();
    for (const line of text.split("\n")) {
      const [suf, count] = line.trim().split(":");
      if (suf === suffix) return Number(count) || 0;
    }
    return 0;
  } catch {
    return null;
  }
}

/* Every check a new password must pass. Returns the problem in plain words, or null. */
export async function checkNewPassword(pw, ctx = {}) {
  const local = passwordProblem(pw, ctx);
  if (local) return local;
  if (ctx.skipBreachCheck) return null;
  const seen = await breachCount(pw);
  if (seen && seen > 0) {
    return "That password has turned up in data breaches on other sites, so attackers try it first. Pick a different one.";
  }
  return null;
}

export const hashPassword = (pw) => bcrypt.hash(String(pw), BCRYPT_COST);

export function needsRehash(hash) {
  try {
    const rounds = bcrypt.getRounds(hash);
    return !(Number.isFinite(rounds) && rounds >= BCRYPT_COST);
  } catch {
    return true;
  }
}

// compared against when the email isn't on the team, so a miss takes as long as a hit
let dummyHash = null;

export async function verifyPassword(pw, hash) {
  if (!hash) {
    dummyHash ||= await bcrypt.hash("no-such-account-placeholder", BCRYPT_COST);
    await bcrypt.compare(String(pw || ""), dummyHash);
    return false;
  }
  return bcrypt.compare(String(pw || ""), hash);
}

export const isStartingPassword = (pw) =>
  [...STARTING_PASSWORDS, process.env.ADMIN_PASSWORD].filter(Boolean).includes(String(pw));
