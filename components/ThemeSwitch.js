"use client";

import { useEffect, useState } from "react";
import { IconMoon } from "./icons";
import { THEME_BAR, themeCookie } from "@/lib/theme";

/* Dark mode switch for the menu.
   The page is already drawn in the right theme by the server (data-theme on <html>), and the
   look of the switch follows that attribute in CSS, so nothing jumps when a page loads.
   The state here only keeps the screen-reader value in step. */
export default function ThemeSwitch() {
  const [dark, setDark] = useState(false);

  useEffect(() => { setDark(document.documentElement.dataset.theme === "dark"); }, []);

  function flip() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { document.cookie = themeCookie(next, window.location.protocol === "https:"); } catch { /* ignore */ }
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", THEME_BAR[next]));
    setDark(next === "dark");
  }

  return (
    <button type="button" className="side-link side-link-dim side-theme" role="switch" aria-checked={dark} onClick={flip}>
      <span className="side-icon"><IconMoon size={16} /></span>
      Dark mode
      <span className="switch theme-switch" aria-hidden="true" />
    </button>
  );
}
