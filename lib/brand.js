/*
 * Brand names shown in the app chrome, the sign-in page and customer-facing
 * pages. For a white-label deployment set the NEXT_PUBLIC_BRAND_* environment
 * variables (and the colours in app/theme.css) — nothing else needs to change.
 * Invoices and the order form also use the business name saved in Settings.
 */
export const BRAND = {
  name: process.env.NEXT_PUBLIC_BRAND_NAME || "Pétalique",
  sub: process.env.NEXT_PUBLIC_BRAND_SUB || "Flora",
  product: process.env.NEXT_PUBLIC_BRAND_PRODUCT || "Studio",
  line: process.env.NEXT_PUBLIC_BRAND_LINE || "Orders, stems, invoices and sales — the whole studio in one place.",
  // A photo of the studio's own work for the sign-in page (a path under /public or a full URL).
  // Leave unset for the plain logo panel.
  image: process.env.NEXT_PUBLIC_BRAND_IMAGE || "",
};

/* Optional colour override for a white-label build: NEXT_PUBLIC_BRAND_COLOR=#1f4e5f
   produces the ribbon colour and its tints without editing theme.css. */
export function brandStyle() {
  const hex = String(process.env.NEXT_PUBLIC_BRAND_COLOR || "").trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  const n = parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const mix = (to, t) => "#" + rgb.map((c) => Math.round(c + (to - c) * t).toString(16).padStart(2, "0")).join("");
  return `:root{--brand:${hex};--brand-deep:${mix(0, 0.25)};--brand-tint:${mix(255, 0.88)};--brand-line:${mix(255, 0.74)};--brand-ink:${mix(0, 0.55)}}`;
}
