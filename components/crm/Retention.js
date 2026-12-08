"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast, downloadCSV } from "../client";
import { send, money0 } from "./kit";
import { CATEGORY_LABEL } from "@/lib/crm-constants";
import { fmtDate } from "../ui";

const LISTS = [
  ["lapsed", "Lapsed customers", "Past their usual re-order rhythm (or 4+ months since a one-off order).", "Check in — it's been a while"],
  ["occasions", "Occasions in the next 30 days", "Birthdays, anniversaries and yearly dates customers have shared.", "Occasion coming up"],
  ["vip", "VIP customers", "Your highest lifetime-value customers — first pick of dates and seasonal pre-orders.", "VIP early access"],
  ["valentines", "Valentine's buyers", "Ordered around Feb 14 before. Start reaching out 3 weeks ahead.", "Valentine's pre-order"],
  ["mothers_day", "Mother's Day buyers", "Ordered in early May before (second Sunday of May in Canada).", "Mother's Day pre-order"],
  ["nurture", "B2C leads in nurture", "Inquiries that went quiet or were lost 60+ days ago.", "Re-engage inquiry"],
];
const CONSENT = {
  ok: ["pill-green", "OK to message"],
  expired: ["pill-amber", "Consent lapsed — call, don't email"],
  check: ["pill-amber", "Check consent"],
  opted_out: ["pill-rust", "Opted out"],
};

export default function Retention({ lists, canExport }) {
  const router = useRouter();
  const [tab, setTab] = useState("lapsed");
  const [sel, setSel] = useState({});
  const rows = (tab === "occasions" ? lists.occ : tab === "mothers_day" ? lists.mothers : lists[tab]) || [];
  const visible = rows.filter((r) => r.consent_state !== "opted_out");
  const optedOut = rows.length - visible.length;
  const meta = LISTS.find(([k]) => k === tab);
  const picked = visible.filter((r) => sel[`${tab}:${r.id}`]);

  async function createTasks() {
    const ids = (picked.length ? picked : visible).map((r) => r.id);
    const r = await send("/api/crm/retention", "POST", { customer_ids: ids, list: tab, title: meta[3] });
    if (r.ok) {
      toast(`${r.data.created} follow-up${r.data.created === 1 ? "" : "s"} created${r.data.skipped ? ` (${r.data.skipped} already had one this month)` : ""}`);
      setSel({});
      router.refresh();
    }
  }
  function exportList() {
    downloadCSV(`petalique-${tab}-${new Date().toISOString().slice(0, 10)}`, visible.map((r) => ({
      name: r.name, phone: r.phone, email: r.email, category: CATEGORY_LABEL[r.category] || "", lifetime_value: Number(r.ltv || 0).toFixed(2),
      last_order: r.last_d ? String(r.last_d).slice(0, 10) : "", occasion: r.occasion_label || "", occasion_date: r.occasion_date || "",
      consent: CONSENT[r.consent_state]?.[1] || "",
    })));
  }

  return (
    <>
      <div className="chip-group" style={{ marginBottom: 12 }}>
        {LISTS.map(([k, l]) => {
          const n = ((k === "occasions" ? lists.occ : k === "mothers_day" ? lists.mothers : lists[k]) || []).filter((r) => r.consent_state !== "opted_out").length;
          return <button key={k} className={"chip" + (tab === k ? " on" : "")} onClick={() => setTab(k)}>{l} · {n}</button>;
        })}
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
          <div className="quick-actions" style={{ justifyContent: "space-between" }}>
            <div><strong>{meta[1]}</strong><div className="muted">{meta[2]}{optedOut ? ` ${optedOut} opted-out customer${optedOut === 1 ? " is" : "s are"} hidden.` : ""}</div></div>
            <div className="quick-actions">
              <button className="btn btn-sm" disabled={!visible.length} onClick={createTasks}>Create follow-up tasks{picked.length ? ` (${picked.length})` : ` for all ${visible.length}`}</button>
              {canExport && <button className="btn btn-ghost btn-sm" disabled={!visible.length} onClick={exportList}>Export CSV</button>}
            </div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="dtable">
            <thead><tr><th style={{ width: 30 }} /><th>Customer</th><th>{tab === "occasions" ? "Occasion" : tab === "nurture" ? "Last deal" : "Last order"}</th><th className="num">Lifetime value</th><th>Category</th><th>Consent</th></tr></thead>
            <tbody>{visible.map((r, i) => (
              <tr key={`${r.id}-${i}`}>
                <td><input type="checkbox" style={{ width: "auto" }} checked={!!sel[`${tab}:${r.id}`]} onChange={(e) => setSel({ ...sel, [`${tab}:${r.id}`]: e.target.checked })} aria-label={`Select ${r.name}`} /></td>
                <td><Link className="rowlink" href={`/customers/${r.id}`}>{r.name}</Link><div className="sub">{[r.phone, r.email].filter(Boolean).join(" · ")}</div></td>
                <td>{tab === "occasions" ? <>{r.occasion_label}<div className="sub">{fmtDate(r.occasion_date)}</div></>
                  : tab === "nurture" ? <>{r.title}<div className="sub">{r.lost_reason || r.stage}</div></>
                  : <>{r.last_d ? fmtDate(r.last_d) : "—"}<div className="sub">{r.days_since != null ? `${r.days_since} days ago${r.usual_gap ? ` · usually every ${r.usual_gap}d` : ""}` : r.occasions_bought || ""}</div></>}</td>
                <td className="num">{r.ltv != null ? money0(r.ltv) : "—"}<div className="sub">{r.n ? `${r.n} orders` : ""}</div></td>
                <td>{CATEGORY_LABEL[r.category] || "—"}</td>
                <td><span className={"pill " + (CONSENT[r.consent_state]?.[0] || "pill-gray")}>{CONSENT[r.consent_state]?.[1] || "—"}</span></td>
              </tr>
            ))}</tbody>
          </table>
          {visible.length === 0 && <div className="empty">Nobody on this list right now.</div>}
        </div>
      </div>
    </>
  );
}
