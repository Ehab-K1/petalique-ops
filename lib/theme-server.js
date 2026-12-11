import { cookies, headers } from "next/headers";
import { THEME_COOKIE, resolveTheme } from "./theme.js";

/* The theme for the page being rendered. Reading the request is fine here: every page already renders per request. */
export async function currentTheme() {
  const [jar, h] = await Promise.all([cookies(), headers()]);
  return resolveTheme(jar.get(THEME_COOKIE)?.value, h.get("x-pathname") || "");
}
