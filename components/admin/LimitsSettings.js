"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { PERIODS, COUNTS } from "@/lib/capacity-shared.js";

const blank = () => ({ id: `l${Date.now().toString(36)}`, label: "", counts: "items", words: "", period: "day", max: "" });

/* Settings → Limits: how much the studio takes on in a day, a weekend, a week or a month. */
export default function LimitsSettings({ limits: initial, upcoming }) {
  const router = useRouter();
  const [rows, setRows] = useState(initial.length ? initial.map((r) => ({ ...r, max: String(r.max) })) : [blank()]);
  const [busy, setBusy] = useState(false);
  const saved = JSON.stringify(initial.map((r) => ({ ...r, max: String(r.max) })));
  const dirty = JSON.stringify(rows.filter((r) => r.label || r.words)) !== saved;
  const set = (i, k) => (e) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));

  async function save(e) {
    e.preventDefault();
    const list = rows.filter((r) => r.label.trim() || r.words.trim());
    const bad = list.find((r) => !r.label.trim() || !r.words.trim() || !(Number(r.max) >= 1));
    if (bad) { toast("Each limit needs a name, the words to look for and a number.", "err"); return; }
    setBusy(true);
    const res = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limits: list }) }).catch(() => null);
    const d = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) { toast(d.error || "Couldn't save.", "err"); return; }
    setRows(d.limits.length ? d.limits.map((r) => ({ ...r, max: String(r.max) })) : [blank()]);
    toast("Limits saved");
    router.refresh();
  }

  return (
    <div className="settings-split">
      <section className="card admin-card">
        <div className="card-title">How much you take on</div>
        <p className="muted settings-lede">
          A limit counts the pieces or orders whose names contain your words, on each day, weekend, week or month. Quotes warn
          you before you promise more, and Today shows what's filling up. Nothing is blocked: online orders still come in.
        </p>
        <form onSubmit={save}>
          <div className="limit-rows">
            {rows.map((r, i) => (
              <fieldset className="limit-row" key={r.id}>
                <legend className="sr-only">Limit {i + 1}</legend>
                <label className="field"><span>Name</span><input value={r.label} maxLength={60} onChange={set(i, "label")} placeholder="Wedding boxes" /></label>
                <label className="field limit-max"><span>At most</span><input type="number" min={1} max={9999} value={r.max} onChange={set(i, "max")} placeholder="10" /></label>
                <label className="field"><span>Counting</span>
                  <select value={r.counts} onChange={set(i, "counts")}>{COUNTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                </label>
                <label className="field"><span>In</span>
                  <select value={r.period} onChange={set(i, "period")}>{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                </label>
                <label className="field limit-words"><span>Whose names contain</span><input value={r.words} maxLength={120} onChange={set(i, "words")} placeholder="Wedding Box, bridal box" /></label>
                <button type="button" className="icon-btn danger limit-x" aria-label={`Remove ${r.label || "this limit"}`}
                  onClick={() => setRows(rows.length > 1 ? rows.filter((_, j) => j !== i) : [blank()])}>×</button>
              </fieldset>
            ))}
          </div>
          <div className="form-foot">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows([...rows, blank()])} disabled={rows.length >= 20}>Add a limit</button>
            <span className={"form-state" + (dirty ? " dirty" : "")}>{dirty ? "Unsaved changes" : "Saved"}</span>
            <button className="btn" type="submit" disabled={busy || !dirty}>{busy ? "Saving…" : "Save"}</button>
          </div>
        </form>
      </section>
      <aside className="card admin-card">
        <div className="card-title">Filling up</div>
        {upcoming.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Nothing in the next six weeks is near a limit.</p>
        ) : (
          <ul className="limit-up">
            {upcoming.map((u) => (
              <li key={`${u.id}-${u.start}`} className={u.over ? "over" : u.full ? "full" : ""}>
                <strong>{u.when}</strong>
                <span>{u.used} of {u.max} {u.label.toLowerCase()}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="field-hint" style={{ marginTop: 12 }}>
          Counting pieces adds up quantities (“2 × Wedding Box” is 2). Counting orders counts each matching order once, which suits full-service events.
        </p>
      </aside>
    </div>
  );
}
