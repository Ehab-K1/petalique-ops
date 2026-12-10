"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "../client";

const TONE_WORD = { ok: "OK", warn: "Worth a look", bad: "Fix this", info: "Optional" };

/* Settings → System: the checks, this deployment, and what's stored. */
export default function SystemSettings({ health }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const { checks, problems, serious, db, photos, records, deployment } = health;

  async function runUpkeep() {
    setRunning(true);
    const res = await fetch("/api/admin/upkeep", { method: "POST" });
    const d = await res.json().catch(() => ({}));
    setRunning(false);
    if (res.ok) {
      toast(d.failed?.length ? `Upkeep ran; ${d.failed.length} job${d.failed.length === 1 ? "" : "s"} failed` : "Upkeep ran: reminders, renewals and recurring orders are up to date");
      router.refresh();
    } else toast(d.error || "Couldn't run the upkeep.", "err");
  }

  const look = problems - serious;
  const headline = serious
    ? `${serious} thing${serious === 1 ? "" : "s"} to fix${look ? `, ${look} worth a look` : ""}`
    : look
      ? `Running, with ${look} thing${look === 1 ? "" : "s"} worth a look`
      : "Everything is running";

  return (
    <>
      <section className={"card admin-card health-head tone-" + (serious ? "bad" : problems ? "warn" : "ok")}>
        <span className="health-bead" aria-hidden="true" />
        <div>
          <div className="health-title">{headline}</div>
          <div className="muted">Checked just now, when this page opened.</div>
        </div>
      </section>

      <section className="card admin-card">
        <div className="card-title">Checks</div>
        <ul className="checks">
          {checks.map((c) => (
            <li key={c.key} className={"check tone-" + c.tone}>
              <span className="check-bead" aria-hidden="true" />
              <div className="check-main">
                <div className="check-title">
                  {c.title}
                  <span className="check-word">{TONE_WORD[c.tone]}</span>
                </div>
                <div className="check-detail" title={c.when || undefined}>{c.detail}</div>
              </div>
              {c.action === "upkeep" && (
                <button type="button" className="btn btn-ghost btn-sm" disabled={running} onClick={runUpkeep}>
                  {running ? "Running…" : "Run it now"}
                </button>
              )}
              {c.action === "business" && <Link className="btn btn-ghost btn-sm" href="/settings?tab=business">Add it</Link>}
              {c.action === "security" && <Link className="btn btn-ghost btn-sm" href="/settings?tab=security">Open Security</Link>}
              {c.action === "privacy" && <Link className="btn btn-ghost btn-sm" href="/settings?tab=privacy">Name someone</Link>}
              {c.action === "payments" && <Link className="btn btn-ghost btn-sm" href="/settings?tab=payments">Open Payments</Link>}
              {c.action === "store" && <Link className="btn btn-ghost btn-sm" href="/settings?tab=store">Open Online store</Link>}
              {c.action === "emails" && <Link className="btn btn-ghost btn-sm" href="/settings?tab=emails">Open Emails</Link>}
            </li>
          ))}
        </ul>
      </section>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card admin-card">
          <div className="card-title">This version</div>
          <dl className="kv">
            <dt>Running as</dt><dd>{deployment.environment}</dd>
            {deployment.commit && <><dt>Version</dt><dd><code>{deployment.commit}</code>{deployment.branch ? ` from ${deployment.branch}` : ""}</dd></>}
            {deployment.message && <><dt>Last change</dt><dd>{deployment.message}</dd></>}
            {deployment.region && <><dt>Server region</dt><dd>{deployment.region}</dd></>}
            <dt>Runtime</dt><dd>Node {deployment.node.replace(/^v/, "")}</dd>
          </dl>
        </section>
        <section className="card admin-card">
          <div className="card-title">What's stored</div>
          <dl className="kv">
            <dt>Database</dt><dd>{db.size}{db.version ? `, PostgreSQL ${db.version}` : ""}</dd>
            <dt>Photos</dt><dd>{photos.count.toLocaleString("en-CA")} ({photos.size})</dd>
            <dt>Orders</dt><dd>{(records.orders || 0).toLocaleString("en-CA")}</dd>
            <dt>Customers</dt><dd>{(records.customers || 0).toLocaleString("en-CA")}</dd>
            <dt>Invoices & quotes</dt><dd>{(records.invoices || 0).toLocaleString("en-CA")}</dd>
            <dt>Leads & contacts</dt><dd>{(records.contacts || 0).toLocaleString("en-CA")}</dd>
            <dt>Audit entries</dt><dd>{(records.activity || 0).toLocaleString("en-CA")}</dd>
          </dl>
          <p className="admin-foot"><Link className="link-green" href="/settings?tab=data">Download a backup</Link></p>
        </section>
      </div>
    </>
  );
}
