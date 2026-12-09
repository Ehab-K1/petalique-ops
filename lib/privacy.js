/*
 * The studio's privacy details (Settings → Privacy), used by the public
 * privacy notice (/privacy). Private businesses in Ontario follow the federal
 * PIPEDA: name someone accountable, say what's collected and why, where it's
 * kept, how long, and how people can see or correct it or complain.
 */
export const DEFAULT_STORAGE =
  "Our systems are run by service providers in the United States, so your information is stored and processed there. While it is there, it can be accessed by courts and authorities under US law.";

export const DEFAULT_PRIVACY = {
  contactName: "",
  contactEmail: "",
  storage: DEFAULT_STORAGE,
  updatedOn: "",
};

export function mergePrivacy(stored) {
  const s = stored && typeof stored === "object" ? stored : {};
  const text = (v, d, max = 600) => (typeof v === "string" ? v.trim().slice(0, max) : d);
  return {
    contactName: text(s.contactName, "", 120),
    contactEmail: text(s.contactEmail, "", 200),
    storage: text(s.storage, DEFAULT_STORAGE) || DEFAULT_STORAGE,
    updatedOn: /^\d{4}-\d{2}-\d{2}$/.test(s.updatedOn || "") ? s.updatedOn : "",
  };
}

export async function getPrivacy(sql) {
  try {
    const r = await sql`SELECT value FROM settings WHERE key = 'privacy'`;
    return mergePrivacy(r[0]?.value);
  } catch {
    return { ...DEFAULT_PRIVACY };
  }
}

export const RISK_WORDS = {
  yes: "Real risk of significant harm",
  no: "No real risk of significant harm",
  unsure: "Still assessing",
};
