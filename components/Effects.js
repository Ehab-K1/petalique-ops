"use client";

import { useEffect } from "react";

/*
 * App-wide feedback for wrong or missing information — mounted once in the root layout,
 * so every form in the app gets it without each one wiring it up.
 *
 *  - a required field left empty, or a field the browser rejects (bad email, number out
 *    of range…): the field turns red and the form gives a short shake;
 *  - the server says no (any error toast), or an inline error message appears
 *    (role="alert" / .error-text, as on the sign-in screen): the form or dialog the
 *    person was just working in shakes.
 *
 * The red mark clears as soon as the field is edited.
 */

const SHAKE = [
  { translate: "0 0" }, { translate: "-9px 0" }, { translate: "8px 0" }, { translate: "-6px 0" },
  { translate: "4px 0" }, { translate: "-2px 0" }, { translate: "0 0" },
];

/*
 * Shake one element. Safe to call from anywhere (e.g. after a custom check fails).
 * Uses the Web Animations API on the `translate` property, so it never disturbs a
 * dialog's own entrance animation or any transform the element already has.
 */
export function shake(el) {
  if (!el || typeof window === "undefined" || !el.animate) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  el.__pfShake?.cancel();
  el.__pfShake = el.animate(SHAKE, { duration: 460, easing: "cubic-bezier(0.36, 0.07, 0.19, 0.97)" });
}

/* What should move: the open dialog first, else the form, else the nearest card. */
function targetFor(node) {
  if (!node || !node.closest) return null;
  return node.closest(".modal-panel") || node.closest("form") || node.closest(".card") || null;
}

export default function Effects() {
  useEffect(() => {
    let last = { el: null, at: 0 };           // where the person last clicked / submitted
    let shookAt = 0;

    function note(e) { last = { el: e.target, at: Date.now() }; }
    function noteEnter(e) { if (e.key === "Enter") note(e); }

    function shakeOnce(el) {
      // the browser fires "invalid" once per bad field — move the form only once
      if (!el || Date.now() - shookAt < 120) return;
      shookAt = Date.now();
      shake(el);
    }

    function onInvalid(e) {
      const field = e.target;
      field.classList.add("is-invalid");
      field.setAttribute("aria-invalid", "true");
      const label = field.closest("label.field, .field");
      if (label) label.classList.add("has-error");
      shakeOnce(targetFor(field) || label || field);
    }

    function onEdit(e) {
      const field = e.target;
      if (!field.classList?.contains("is-invalid")) return;
      if (field.checkValidity && !field.checkValidity()) return;
      field.classList.remove("is-invalid");
      field.removeAttribute("aria-invalid");
      field.closest("label.field, .field")?.classList.remove("has-error");
    }

    function context() {
      const open = document.querySelectorAll(".modal-panel");
      if (open.length) return open[open.length - 1];
      if (Date.now() - last.at < 8000) {
        return targetFor(last.el) || last.el?.closest?.("button, a") || null;
      }
      return null;
    }

    function onToast(e) {
      if (e.detail?.type !== "err") return;
      shakeOnce(context());
    }

    // inline error messages appearing anywhere on the page
    const seen = new WeakSet();
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.addedNodes) {
          if (node.nodeType !== 1) continue;
          const msgs = node.matches?.('[role="alert"], .error-text') ? [node]
            : node.querySelectorAll ? [...node.querySelectorAll('[role="alert"], .error-text')] : [];
          for (const m of msgs) {
            if (seen.has(m) || !m.textContent.trim() || m.closest(".toast-stack")) continue;
            seen.add(m);
            shakeOnce(targetFor(m) || m);
          }
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });

    document.addEventListener("pointerdown", note, true);
    document.addEventListener("submit", note, true);
    document.addEventListener("keydown", noteEnter, true);
    document.addEventListener("invalid", onInvalid, true);
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    window.addEventListener("pf-toast", onToast);
    return () => {
      mo.disconnect();
      document.removeEventListener("pointerdown", note, true);
      document.removeEventListener("submit", note, true);
      document.removeEventListener("keydown", noteEnter, true);
      document.removeEventListener("invalid", onInvalid, true);
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
      window.removeEventListener("pf-toast", onToast);
    };
  }, []);
  return null;
}
