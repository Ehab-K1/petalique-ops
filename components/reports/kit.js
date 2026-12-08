/*
 * Building blocks for the report pages. No hooks — they render on the server.
 */
import { money } from "../ui";

export const money0 = (v) => {
  const x = Number(v) || 0;
  const s = "$" + Math.round(Math.abs(x)).toLocaleString("en-CA");
  return x < -0.5 ? "−" + s : s;
};
export const pct = (v, digits = 0) => (v == null || !Number.isFinite(v) ? "—" : `${v.toFixed(digits)}%`);
export const int = (v) => (Number(v) || 0).toLocaleString("en-CA");

/* "+12%" in green, "−8%" in red; inverse for costs, where up is bad */
export function Delta({ cur, prev, inverse = false, vs, newText }) {
  const c = Number(cur) || 0;
  const p = Number(prev) || 0;
  if (prev == null) return null;
  let text;
  let tone = "flat";
  if (Math.abs(p) < 0.005) {
    if (Math.abs(c) < 0.005) text = "No change";
    else if (newText) return <span className="delta good">{newText}</span>;
    else return <span className="delta flat">{vs ? `none in ${vs}` : "none before"}</span>;
  } else {
    const ch = ((c - p) / Math.abs(p)) * 100;
    if (Math.abs(ch) < 0.5) text = "No change";
    else {
      text = `${ch > 0 ? "+" : "−"}${Math.abs(ch) >= 100 ? Math.round(Math.abs(ch)) : Math.abs(ch).toFixed(Math.abs(ch) < 10 ? 1 : 0)}%`;
      tone = (ch > 0) !== inverse ? "good" : "bad";
    }
  }
  return (
    <span className={`delta ${tone}`}>
      {text}{vs ? <span className="delta-vs"> vs {vs}</span> : null}
    </span>
  );
}

/* One figure in a strip: label, value, then change or a note */
export function Figure({ label, value, prev, inverse, vs, note, tone }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value" style={tone === "bad" ? { color: "var(--bad)" } : tone === "good" ? { color: "var(--ok)" } : undefined}>{value}</div>
      <div className="kpi-sub">
        {prev !== undefined && <Delta cur={prev.cur} prev={prev.prev} inverse={inverse} vs={vs} />}
        {note && <span className="kpi-note">{prev !== undefined ? " · " : ""}{note}</span>}
      </div>
    </div>
  );
}

/* Bars over time, with last period marked as a tick on each bar */
export function TrendBars({ buckets, field = "sales", compare, fmt = money0, height = 190, currentLabel = "This period", compareLabel }) {
  const vals = buckets.map((b) => Number(b[field]) || 0);
  const prevVals = compare ? buckets.map((_, i) => (compare[i] == null ? null : Number(compare[i]) || 0)) : null;
  const max = Math.max(1, ...vals, ...(prevVals || []).filter((v) => v != null));
  const nice = niceMax(max);
  const every = Math.max(1, Math.ceil(buckets.length / 12));
  const total = vals.reduce((s, v) => s + v, 0);
  if (total === 0 && !(prevVals || []).some((v) => v)) {
    return <div className="empty">Nothing to chart for this period yet.</div>;
  }
  return (
    <div className="trend">
      <div className="trend-frame" style={{ height }}>
        <div className="trend-grid" aria-hidden="true">
          <span style={{ bottom: "100%" }}><em>{fmt(nice)}</em></span>
          <span style={{ bottom: "50%" }}><em>{fmt(nice / 2)}</em></span>
          <span style={{ bottom: 0 }}><em>{fmt(0)}</em></span>
        </div>
        <div className="trend-plot" role="img" aria-label={`${currentLabel}: ${fmt(total)} in total`}>
          {buckets.map((b, i) => {
            const v = vals[i];
            const pv = prevVals ? prevVals[i] : null;
            return (
              <div className="trend-col" key={b.key}>
                <span className="trend-tip">
                  <strong>{b.long}</strong>
                  <span>{fmt(v)}</span>
                  {pv != null && <span className="muted">{compareLabel}: {fmt(pv)}</span>}
                </span>
                {pv != null && pv > 0 && <span className="trend-prev" style={{ bottom: `${(pv / nice) * 100}%` }} />}
                <span className="trend-bar" style={{ height: `${v > 0 ? Math.max(1.2, (v / nice) * 100) : 0}%` }} />
              </div>
            );
          })}
        </div>
      </div>
      <div className="trend-labels" aria-hidden="true">
        {buckets.map((b, i) => <span key={b.key}>{i % every === 0 ? b.label : ""}</span>)}
      </div>
      {compare && compareLabel && (
        <div className="trend-legend">
          <span><i className="lg-bar" /> {currentLabel}</span>
          <span><i className="lg-prev" /> {compareLabel}</span>
        </div>
      )}
    </div>
  );
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / p;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return step * p;
}

/* Paired bars: money in vs out */
export function InOutBars({ buckets, height = 170 }) {
  const max = Math.max(1, ...buckets.flatMap((b) => [b.cash_in, b.cash_out]));
  const nice = niceMax(max);
  const every = Math.max(1, Math.ceil(buckets.length / 12));
  if (!buckets.some((b) => b.cash_in || b.cash_out)) return <div className="empty">No money in or out in this period.</div>;
  return (
    <div className="trend">
      <div className="trend-frame" style={{ height }}>
        <div className="trend-grid" aria-hidden="true">
          <span style={{ bottom: "100%" }}><em>{money0(nice)}</em></span>
          <span style={{ bottom: "50%" }}><em>{money0(nice / 2)}</em></span>
          <span style={{ bottom: 0 }}><em>$0</em></span>
        </div>
        <div className="trend-plot pairs">
          {buckets.map((b) => (
            <div className="trend-col" key={b.key}>
              <span className="trend-tip">
                <strong>{b.long}</strong>
                <span>In {money0(b.cash_in)}</span>
                <span>Out {money0(b.cash_out)}</span>
                <span className="muted">Net {money0(b.cash_in - b.cash_out)}</span>
              </span>
              <span className="trend-bar" style={{ height: `${b.cash_in > 0 ? Math.max(1.2, (b.cash_in / nice) * 100) : 0}%` }} />
              <span className="trend-bar out" style={{ height: `${b.cash_out > 0 ? Math.max(1.2, (b.cash_out / nice) * 100) : 0}%` }} />
            </div>
          ))}
        </div>
      </div>
      <div className="trend-labels" aria-hidden="true">
        {buckets.map((b, i) => <span key={b.key}>{i % every === 0 ? b.label : ""}</span>)}
      </div>
      <div className="trend-legend">
        <span><i className="lg-bar" /> Money in</span>
        <span><i className="lg-out" /> Money out</span>
      </div>
    </div>
  );
}

/* Ranked rows with a share bar: products, sources, categories… */
export function ShareBars({ rows, value = "sales", fmt = money0, sub, compareVs, limit = 10, empty = "Nothing in this period." }) {
  const list = rows.slice(0, limit);
  const total = rows.reduce((s, r) => s + (Number(r[value]) || 0), 0);
  const max = Math.max(1, ...list.map((r) => Number(r[value]) || 0));
  if (!list.length || total === 0) return <div className="empty" style={{ padding: "18px 0" }}>{empty}</div>;
  return (
    <div className="share">
      {list.map((r, i) => {
        const v = Number(r[value]) || 0;
        return (
          <div className="share-row" key={r.key || r.label || i}>
            <div className="share-label">
              <span>{r.href ? <a href={r.href}>{r.label}</a> : r.label}</span>
              {sub && <small>{sub(r)}</small>}
            </div>
            <div className="share-track"><span style={{ width: `${(v / max) * 100}%` }} /></div>
            <div className="share-val">
              <span>{fmt(v)}</span>
              <small>
                {total > 0 ? `${Math.round((v / total) * 100)}%` : ""}
                {compareVs && r.prevSales !== undefined && <> · <Delta cur={v} prev={r.prevSales} newText="new" /></>}
              </small>
            </div>
          </div>
        );
      })}
      {rows.length > limit && <div className="muted" style={{ paddingTop: 8 }}>And {rows.length - limit} more in the download.</div>}
    </div>
  );
}

/* Seven columns, Monday to Sunday */
export function WeekdayBars({ days, field = "sales", fmt = money0 }) {
  const max = Math.max(1, ...days.map((d) => d[field]));
  if (!days.some((d) => d[field])) return <div className="empty" style={{ padding: "18px 0" }}>No orders in this period.</div>;
  return (
    <div className="weekdays">
      {days.map((d) => (
        <div className="weekday" key={d.label}>
          <div className="weekday-bar"><span style={{ height: `${(d[field] / max) * 100}%` }} /></div>
          <div className="weekday-label">{d.label}</div>
          <div className="weekday-val">{fmt(d[field])}</div>
          <div className="weekday-sub">{d.orders} order{d.orders === 1 ? "" : "s"}</div>
        </div>
      ))}
    </div>
  );
}

/* A meter for a rate that should be high (on time, photo proof) */
export function Meter({ value, label, note }) {
  const v = value == null ? null : Math.max(0, Math.min(100, value));
  return (
    <div className="meter">
      <div className="meter-head"><span>{label}</span><strong>{v == null ? "—" : `${Math.round(v)}%`}</strong></div>
      <div className="meter-track"><span style={{ width: `${v || 0}%` }} /></div>
      {note && <div className="meter-note">{note}</div>}
    </div>
  );
}

export function Section({ title, aside, children, className = "" }) {
  return (
    <section className={"card report-card " + className}>
      <div className="card-title">{title}<span className="spacer" />{aside}</div>
      {children}
    </section>
  );
}
