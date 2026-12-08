"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/*
 * Keeps every open page in step with the database.
 *  - polls /api/sync (a single tiny query) every 5s while the tab is visible,
 *    slowing to 30s after 3 idle minutes and pausing after 10 (so an iPad left
 *    on the order board doesn't keep the database awake all night) — any tap,
 *    key or returning to the tab resumes instantly;
 *  - when anything changed, re-renders the page's server data in place
 *    (router.refresh keeps form state, scroll and open panels);
 *  - when this tab saves something, other open tabs are told instantly via
 *    BroadcastChannel instead of waiting for their next poll;
 *  - never refreshes underneath someone mid-typing or mid-drag — it waits.
 */
export default function LiveSync() {
  const router = useRouter();
  const last = useRef(null);
  const pending = useRef(false);
  const lastInput = useRef(Date.now());
  const [state, setState] = useState("live"); // live | idle | paused | offline

  useEffect(() => {
    let timer;
    let stopped = false;
    const chan = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("pf-sync") : null;

    function busy() {
      const a = document.activeElement;
      const typing = a && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && !["checkbox", "radio", "button", "submit"].includes(a.type)));
      return typing || !!document.querySelector(".dragging");
    }

    function applyIfReady() {
      if (pending.current && !busy()) {
        pending.current = false;
        router.refresh();
      }
    }

    async function check() {
      if (document.hidden) return;
      try {
        const res = await fetch("/api/sync", { cache: "no-store" });
        if (!res.ok) throw new Error("sync");
        const d = await res.json();
        if (last.current !== null && d.v !== last.current) {
          pending.current = true;
          window.dispatchEvent(new Event("pf-data-changed"));
        }
        last.current = d.v;
        setState(Date.now() - lastInput.current > 180000 ? "idle" : "live");
      } catch {
        setState("offline");
      }
      applyIfReady();
    }

    function schedule() {
      clearTimeout(timer);
      if (stopped) return;
      const quiet = Date.now() - lastInput.current;
      if (quiet > 600000) { setState("paused"); return; } // resumes on input / focus
      timer = setTimeout(async () => { await check(); schedule(); }, quiet > 180000 ? 30000 : 5000);
    }

    function poke() { check(); schedule(); }
    function onInput() {
      const wasIdle = Date.now() - lastInput.current > 180000;
      lastInput.current = Date.now();
      if (wasIdle) poke();
    }
    function onVisible() { if (!document.hidden) { lastInput.current = Date.now(); poke(); } }

    // Tell other tabs as soon as this tab writes anything.
    if (!window.__pfFetchPatched) {
      window.__pfFetchPatched = true;
      const orig = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const res = await orig(input, init);
        try {
          const method = (init?.method || "GET").toUpperCase();
          const url = typeof input === "string" ? input : input?.url || "";
          if (method !== "GET" && url.startsWith("/api/") && res.ok) {
            window.dispatchEvent(new Event("pf-local-write"));
          }
        } catch {}
        return res;
      };
    }
    async function rebaseline() {
      // this tab already refreshed itself after its own write — just record the new version
      try {
        const d = await (await fetch("/api/sync", { cache: "no-store" })).json();
        last.current = d.v;
      } catch {}
    }
    function onLocalWrite() {
      chan?.postMessage("changed");
      setTimeout(rebaseline, 300);
    }
    if (chan) chan.onmessage = () => poke();

    check();
    schedule();
    const applyTimer = setInterval(applyIfReady, 1000);
    window.addEventListener("pf-local-write", onLocalWrite);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    ["pointerdown", "keydown", "scroll"].forEach((e) => window.addEventListener(e, onInput, { passive: true }));
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(applyTimer);
      chan?.close();
      window.removeEventListener("pf-local-write", onLocalWrite);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      ["pointerdown", "keydown", "scroll"].forEach((e) => window.removeEventListener(e, onInput));
    };
  }, [router]);

  return (
    <span className={"live-dot live-" + state}
      title={state === "live" ? "Live — updates from your team appear automatically"
        : state === "idle" ? "Live (checking less often while idle)"
        : state === "paused" ? "Paused while idle — click anywhere to catch up" : "Offline — reconnecting…"}>
      <span className="live-dot-core" />
      <span className="live-dot-label">{state === "offline" ? "Offline" : state === "paused" ? "Paused" : "Live"}</span>
    </span>
  );
}
