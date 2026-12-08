"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { IconChevronRight, IconPrinter, IconDownload } from "../icons";
import { MoreMenu } from "../crm/kit";

const UNITS = [
  ["month", "Month"],
  ["quarter", "Quarter"],
  ["year", "Year"],
  ["rolling", "Last 12 months"],
  ["custom", "Custom"],
];

/* The period picker: choose a unit, step with ‹ ›, compare with another period. */
export default function ReportsBar({ unit, label, prevAt, nextAt, from, last, compare, hideCompare, showBasis, basis, downloads = [] }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [cFrom, setCFrom] = useState(from);
  const [cTo, setCTo] = useState(last);

  function go(patch) {
    const q = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v == null || v === "") q.delete(k);
      else q.set(k, v);
    }
    router.push(`/reports?${q.toString()}`, { scroll: false });
  }

  function pickUnit(u) {
    if (u === "custom") go({ range: "custom", from, to: last, at: null });
    else go({ range: u, at: null, from: null, to: null });
  }

  return (
    <div className="report-bar no-print">
      <div className="seg" role="group" aria-label="Report period">
        {UNITS.map(([u, l]) => (
          <button key={u} type="button" className={unit === u ? "on" : ""} onClick={() => pickUnit(u)}>{l}</button>
        ))}
      </div>

      {unit === "custom" ? (
        <form className="report-custom" onSubmit={(e) => { e.preventDefault(); if (cFrom && cTo) go({ range: "custom", from: cFrom, to: cTo }); }}>
          <input type="date" value={cFrom} onChange={(e) => setCFrom(e.target.value)} aria-label="From" />
          <span className="muted">to</span>
          <input type="date" value={cTo} min={cFrom} onChange={(e) => setCTo(e.target.value)} aria-label="To" />
          <button className="btn btn-sm" type="submit">Show</button>
        </form>
      ) : (
        <div className="report-step">
          <button type="button" className="icon-btn" disabled={!prevAt} onClick={() => go({ at: prevAt })} aria-label="Earlier period">
            <IconChevronRight size={16} style={{ transform: "rotate(180deg)" }} />
          </button>
          <span className="report-step-label">{label}</span>
          <button type="button" className="icon-btn" disabled={!nextAt} onClick={() => go({ at: nextAt })} aria-label="Later period">
            <IconChevronRight size={16} />
          </button>
        </div>
      )}

      <div className="report-bar-right">
        {!hideCompare && (
          <label className="report-compare">
            <span>vs</span>
            <select className="quiet" value={compare} onChange={(e) => go({ compare: e.target.value })} aria-label="Compare with">
              <option value="previous">the period before</option>
              <option value="last_year">the same time last year</option>
              <option value="none">no comparison</option>
            </select>
          </label>
        )}

        {showBasis && (
          <div className="seg seg-sm" role="group" aria-label="Count money when">
            <button type="button" className={basis !== "cash" ? "on" : ""} onClick={() => go({ basis: null })} title="Sales count on the day the order goes out">When orders go out</button>
            <button type="button" className={basis === "cash" ? "on" : ""} onClick={() => go({ basis: "cash" })} title="Sales count on the day the money arrives">When money arrives</button>
          </div>
        )}

        <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.print()} title="Print or save as PDF">
          <IconPrinter size={14} /> Print
        </button>
        {downloads.length > 0 && (
          downloads.length === 1 ? (
            <a className="btn btn-ghost btn-sm" href={downloads[0].href} download title={`Download “${downloads[0].label}” as a spreadsheet`}><IconDownload size={14} /> Download</a>
          ) : (
            <MoreMenu label="Download a spreadsheet" text="Download" icon={<IconDownload size={14} />}
              items={downloads.map((d) => ({ label: d.label, href: d.href, download: true }))} />
          )
        )}
      </div>
    </div>
  );
}
