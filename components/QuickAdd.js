"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { IconPlus } from "./icons";

/*
 * The "New" button at the top of the sheet.
 *
 * Opening it pours the quick actions out of the plus like drops of ink: the round
 * buttons are drawn twice — once as plain blobs inside a "goo" layer (an SVG blur +
 * alpha threshold, so blobs that touch melt into each other), and once as the real
 * links laid exactly on top. While the blobs travel they stretch and pinch off from
 * the plus; once they land the goo layer fades out and only the crisp links remain,
 * so the 3D tilt on hover never shows a blob peeking out from behind.
 */

const STEP = 50;        // px between one action and the next
const STAGGER = 32;     // ms between drops on the way out
const TRAVEL = 560;     // ms for one drop to land

export default function QuickAdd({ items }) {
  const [open, setOpen] = useState(false);
  const [settled, setSettled] = useState(false);
  const wrap = useRef(null);
  const first = useRef(null);
  const viaKeyboard = useRef(false);
  const n = items.length;

  // once every drop has landed, hide the goo copies
  useEffect(() => {
    if (!open) { setSettled(false); return; }
    const t = setTimeout(() => setSettled(true), (n - 1) * STAGGER + TRAVEL);
    if (viaKeyboard.current) setTimeout(() => first.current?.focus(), 120);
    return () => clearTimeout(t);
  }, [open, n]);

  useEffect(() => {
    if (!open) return;
    function onKey(e) { if (e.key === "Escape") { setOpen(false); wrap.current?.querySelector(".qa-fab")?.focus(); } }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // the 3D tilt follows the pointer across the hovered action
  function tilt(e) {
    if (e.pointerType === "touch") return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--ry", `${(px * 16).toFixed(2)}deg`);
    el.style.setProperty("--rx", `${(-py * 22).toFixed(2)}deg`);
    el.style.setProperty("--gx", `${((px + 0.5) * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${((py + 0.5) * 100).toFixed(1)}%`);
  }
  function untilt(e) {
    const el = e.currentTarget;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
  }

  const cls = "qa" + (open ? " open" : "") + (settled ? " settled" : "");

  return (
    <div className={cls} ref={wrap} style={{ "--n": n, "--step": `${STEP}px` }}>
      <svg className="qa-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <filter id="pf-goo" x="-60%" y="-10%" width="220%" height="120%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceGraphic" stdDeviation="6.5" result="blur" />
            <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" result="goo" />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>

      {open && <div className="menu-overlay" onMouseDown={() => setOpen(false)} />}

      <div className="qa-goo" aria-hidden="true">
        <span className="qa-blob qa-blob-main" />
        {items.map((q, i) => (
          <span key={q.href} className="qa-blob" style={{ "--i": i, "--ri": n - 1 - i }} />
        ))}
      </div>

      <div className="qa-list" role="menu" aria-label="Create something new" inert={!open}>
        {items.map((q, i) => {
          const Ic = q.icon;
          return (
            <Link key={q.href} href={q.href} prefetch={false} role="menuitem"
              ref={i === 0 ? first : undefined}
              className="qa-item" style={{ "--i": i, "--ri": n - 1 - i }}
              onClick={() => setOpen(false)}
              onPointerMove={tilt} onPointerLeave={untilt}>
              <span className="qa-tilt">
                <span className="qa-label">{q.label}</span>
                <span className="qa-bubble"><Ic size={16} /></span>
              </span>
            </Link>
          );
        })}
      </div>

      <button type="button" className="qa-fab"
        onClick={(e) => { viaKeyboard.current = e.detail === 0; setOpen((o) => !o); }}
        aria-haspopup="menu" aria-expanded={open} aria-label={open ? "Close the New menu" : "New"}
        title={open ? undefined : "New…"}>
        <IconPlus size={18} />
      </button>
    </div>
  );
}
