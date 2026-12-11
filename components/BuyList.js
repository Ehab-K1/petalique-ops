"use client";

import Link from "next/link";
import { toast } from "./client";
import { money } from "./ui";

const shortDay = (iso) => {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  return y ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) : "";
};
const buyWords = (r) => (r.bunches ? `${r.bunches} bunch${r.bunches === 1 ? "" : "es"} (${r.buy} stems)` : `${r.buy} stems`);

/* What the booked orders need from the cooler, and what to buy for them. */
export default function BuyList({ data, canEdit }) {
  const toBuy = data.list.filter((r) => r.short > 0);
  const covered = data.list.filter((r) => r.short <= 0);
  const total = toBuy.reduce((s, r) => s + (r.cost || 0), 0);
  const unknownCost = toBuy.some((r) => r.cost === null);

  async function copy() {
    const text = [`To buy for ${shortDay(data.from)} to ${shortDay(data.to)}:`, ...toBuy.map((r) => `${r.name}: ${buyWords(r)}`)].join("\n");
    try { await navigator.clipboard.writeText(text); toast("List copied"); } catch { toast("Couldn't copy. Select the table instead.", "err"); }
  }
  function csv() {
    const rows = [["Variety", "Needed", "On hand", "Short", "Stems per bunch", "Bunches", "Buy (stems)", "Est. cost"],
      ...data.list.map((r) => [r.name, r.need, r.have, r.short, r.per ?? "", r.bunches ?? "", r.short > 0 ? r.buy : 0, r.cost ?? ""])];
    const body = rows.map((row) => row.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `buy-list-${data.from}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-title">
        To buy for the next two weeks
        <small>{shortDay(data.from)} to {shortDay(data.to)}</small>
        <span className="spacer" />
        {toBuy.length > 0 && <><button type="button" className="btn btn-ghost btn-sm" onClick={copy}>Copy the list</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={csv}>Download CSV</button></>}
      </div>
      {data.recipes === 0 ? (
        <div className="empty">
          Add recipes and this works out the stems your booked orders need, minus what's in the cooler, in whole bunches.
          {canEdit && <> <Link className="link-green" href="/inventory?tab=costs">Add recipes</Link></>}
        </div>
      ) : data.list.length === 0 ? (
        <div className="empty">Nothing booked in the next two weeks needs stems from a recipe.</div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="dtable buy-table">
              <thead><tr><th>Variety</th><th className="num hide-sm">Needed</th><th className="num hide-sm">On hand</th><th className="num hide-sm">Short</th><th>Buy</th><th className="num">Est. cost</th></tr></thead>
              <tbody>
                {[...toBuy, ...covered].map((r) => (
                  <tr key={r.key} className={r.short > 0 ? "" : "is-covered"}>
                    <td><strong>{r.name}</strong></td>
                    <td className="num hide-sm">{r.need}</td>
                    <td className="num hide-sm">{r.have}</td>
                    <td className="num hide-sm">{r.short > 0 ? <strong className="short">{r.short}</strong> : "—"}</td>
                    <td>{r.short > 0 ? buyWords(r) : <span className="muted">covered</span>}{r.short > 0 && !r.per && <span className="muted"> · no bunch size</span>}</td>
                    <td className="num">{r.short > 0 ? (r.cost !== null ? money(r.cost) : <span className="muted">—</span>) : ""}</td>
                  </tr>
                ))}
              </tbody>
              {toBuy.length > 0 && (
                <tfoot><tr><td>Estimated{unknownCost ? ", for the stems with a cost" : ""}</td><td className="hide-sm" colSpan={3} /><td /><td className="num"><strong>{money(total)}</strong></td></tr></tfoot>
              )}
            </table>
          </div>
          {(data.noRecipe.length > 0 || data.typed > 0) && (
            <p className="field-hint" style={{ marginTop: 12 }}>
              {data.noRecipe.length > 0 && <>Not counted, no recipe yet: {data.noRecipe.slice(0, 4).map((x) => `${x.name} (${x.qty})`).join(", ")}{data.noRecipe.length > 4 ? ` and ${data.noRecipe.length - 4} more` : ""}. </>}
              {data.typed > 0 && <>{data.typed} order{data.typed === 1 ? " was" : "s were"} typed in by hand without lines, so {data.typed === 1 ? "it isn't" : "they aren't"} counted. </>}
              {canEdit && data.noRecipe.length > 0 && <Link className="link-green" href="/inventory?tab=costs">Add recipes</Link>}
            </p>
          )}
        </>
      )}
    </div>
  );
}
