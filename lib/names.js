/* Shared by server pages and client components — no imports. */
const BUSINESS_WORDS = /\b(hall|hotel|inc|ltd|llc|corp|company|group|events?|banquet|studio|venue|centre|center|restaurant|caf[eé]|church|mosque|temple|school|clinic|office|association|club|lounge|spa|salon|boutique|services|solutions|team|weddings?)\b/i;

/* "Mariam Ali" -> "Mariam"; a business name ("The Grand Banquet Hall") -> "" */
export function firstNameOf(name) {
  const n = String(name || "").trim();
  if (!n || /^the\s/i.test(n) || BUSINESS_WORDS.test(n) || n.split(/\s+/).length > 3) return "";
  return n.split(/\s+/)[0];
}
