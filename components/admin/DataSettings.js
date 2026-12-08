import Link from "next/link";
import { IconDownload, IconDatabase } from "../icons";

const GROUPS = [
  ["Studio", ["customers", "orders", "invoices", "payments", "expenses", "inventory", "catalog"]],
  ["Sales", ["businesses", "contacts", "deals", "outreach", "tasks", "contracts", "purchase-orders"]],
  ["Team and records", ["team", "audit-log", "sign-ins"]],
];

/* Settings → Data & backup (server-rendered: plain download links) */
export default function DataSettings({ datasets, counts, lastBackup, photos }) {
  const total = datasets.reduce((s, [k]) => s + (counts[k] || 0), 0);
  const byKey = Object.fromEntries(datasets.map((d) => [d[0], d]));
  return (
    <>
      <section className="card admin-card backup-card">
        <span className="backup-icn" aria-hidden="true"><IconDatabase size={22} /></span>
        <div className="backup-main">
          <div className="card-title">Full backup</div>
          <p>
            Every part of the app as spreadsheets in one .zip: {total.toLocaleString("en-CA")} rows across {datasets.length} files,
            trash included. Keep a copy somewhere safe each month, or hand it to your accountant.
          </p>
          <p className="muted">
            {lastBackup
              ? <>Last downloaded {lastBackup.when} by {lastBackup.who}.</>
              : <>No backup downloaded yet.</>}
            {photos.count > 0 && <>{" "}The {photos.count.toLocaleString("en-CA")} photo{photos.count === 1 ? "" : "s"} ({photos.size}) stay in the database and aren't in the zip.</>}
          </p>
        </div>
        <a className="btn" href="/api/admin/backup" download>
          <IconDownload size={15} /> Download full backup
        </a>
      </section>

      <div className="data-head">
        <div className="section-title">One spreadsheet at a time</div>
        <Link className="link-green" href="/audit?area=report">Who downloaded what</Link>
      </div>
      <div className="data-groups">
        {GROUPS.map(([title, keys]) => (
          <section className="card admin-card data-group" key={title}>
            <div className="card-title">{title}</div>
            <ul className="data-list">
              {keys.map((key) => {
                const d = byKey[key];
                if (!d) return null;
                const n = counts[key] || 0;
                return (
                  <li key={key} className="data-row">
                    <div className="data-main">
                      <div className="data-name">{d[1]}</div>
                      {d[2] && <div className="data-desc">{d[2]}</div>}
                    </div>
                    <span className="data-n">{n.toLocaleString("en-CA")} {n === 1 ? "row" : "rows"}</span>
                    <a className="icon-btn" href={`/api/admin/backup?set=${key}`} download
                      title={`Download ${d[1]} as a spreadsheet`} aria-label={`Download ${d[1]} as a spreadsheet`}>
                      <IconDownload size={15} />
                    </a>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <p className="admin-foot">
        Downloads leave out passwords, sign-in counters, private share links and photo files. Each download is
        recorded in the audit log.
      </p>
    </>
  );
}
