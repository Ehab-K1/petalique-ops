"use client";

import Link from "next/link";

/* Friendly failure screen for the Sales CRM — the rest of the app keeps working. */
export default function CrmError({ error, reset }) {
  return (
    <div className="page">
      <div className="card" style={{ textAlign: "center", padding: 40 }}>
        <div className="page-title">This page couldn’t load</div>
        <p className="muted" style={{ margin: "8px 0 16px" }}>
          Nothing was lost. It's usually a dropped connection — try again. If it keeps happening, the error reference below helps us find it.
        </p>
        {error?.digest && <p className="muted" style={{ marginBottom: 16 }}>Reference: {error.digest}</p>}
        <div className="quick-actions" style={{ justifyContent: "center" }}>
          <button className="btn" onClick={() => reset()}>Try again</button>
          <Link className="btn btn-ghost" href="/">Back to the dashboard</Link>
        </div>
      </div>
    </div>
  );
}
