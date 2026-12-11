import { test } from "node:test";
import assert from "node:assert/strict";
import { THEME_COOKIE, THEME_BAR, isPublicPath, resolveTheme, themeCookie } from "../lib/theme.js";

test("app pages follow the saved choice, and light is the default", () => {
  assert.equal(resolveTheme("dark", "/orders"), "dark");
  assert.equal(resolveTheme("dark", "/"), "dark");
  assert.equal(resolveTheme("dark", "/login"), "dark");
  assert.equal(resolveTheme("light", "/orders"), "light");
  assert.equal(resolveTheme(undefined, "/orders"), "light");
  assert.equal(resolveTheme("purple", "/orders"), "light");
  assert.equal(resolveTheme("DARK", "/orders"), "light");
});

test("customer-facing pages always stay light", () => {
  for (const p of ["/order", "/order/thanks", "/privacy", "/i/abc123", "/p/abc123", "/r/abc123", "/u/abc123"]) {
    assert.equal(isPublicPath(p), true, p);
    assert.equal(resolveTheme("dark", p), "light", p);
  }
});

test("staff pages with a similar start are not mistaken for public ones", () => {
  for (const p of ["/orders", "/orders/12", "/invoices", "/inventory", "/planner", "/payments", "/reports", "/customers/3", "/privacy-settings", "/ordering"]) {
    assert.equal(isPublicPath(p), false, p);
  }
  assert.equal(isPublicPath(""), false);
  assert.equal(isPublicPath(undefined), false);
});

test("the cookie lasts a year, is lax, and only ever holds dark or light", () => {
  assert.equal(themeCookie("dark", false), `${THEME_COOKIE}=dark; Path=/; Max-Age=31536000; SameSite=Lax`);
  assert.equal(themeCookie("light", true), `${THEME_COOKIE}=light; Path=/; Max-Age=31536000; SameSite=Lax; Secure`);
  assert.equal(themeCookie("<script>", false).split(";")[0], `${THEME_COOKIE}=light`);
});

test("the phone's address bar has a colour for each theme", () => {
  assert.match(THEME_BAR.light, /^#[0-9a-f]{6}$/);
  assert.match(THEME_BAR.dark, /^#[0-9a-f]{6}$/);
  assert.notEqual(THEME_BAR.light, THEME_BAR.dark);
});
