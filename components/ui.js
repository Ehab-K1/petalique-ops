// Server components read raw Postgres rows, where DATE columns arrive as JS Date
// objects (UTC midnight) rather than strings. Client components instead receive
// props already JSON-serialized by Next.js, where the same column is an ISO string.
// String(dateObject).slice(0,10) silently produces garbage (e.g. "Sun Jul 06") which
// then parses as Invalid Date — that's the "works in the app, Invalid Date on the
// PDF" bug. Normalize both shapes to a YYYY-MM-DD string via UTC getters first.
function toISODateString(d) {
  if (d instanceof Date) {
    if (isNaN(d.getTime())) return "";
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  return String(d).slice(0, 10);
}

/* Today's date in the viewer's own time zone (Toronto for the studio). Using
   new Date().toISOString() gives the UTC date — "tomorrow" every evening. */
export function localDateISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function fmtDate(d) {
  if (!d) return "—";
  const iso = toISODateString(d);
  const date = new Date(iso + "T00:00:00");
  if (isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-CA", { month: "short", day: "numeric" });
}

export function fmtDateLong(d) {
  if (!d) return "—";
  const iso = toISODateString(d);
  const date = new Date(iso + "T00:00:00");
  if (isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" });
}

export function money(n) {
  const v = Number(n || 0);
  return "$" + v.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function daysSince(d) {
  if (!d) return 0;
  const iso = toISODateString(d);
  const t = new Date(iso + "T00:00:00").getTime();
  if (isNaN(t)) return 0;
  const ms = Date.now() - t;
  return Math.max(0, Math.floor(ms / 86400000));
}

const STATUS_LABEL = {
  pending: "Pending",
  confirmed: "Confirmed",
  prepping: "Prepping",
  out_for_delivery: "Out for delivery",
  ready_for_pickup: "Ready for pickup",
  delivered: "Delivered",
  picked_up: "Picked up",
  cancelled: "Cancelled",
};

/* Order status as a bead and a word (see .status in globals.css). */
export function StatusPill({ status }) {
  return (
    <span className={"status st-" + status}>
      <i aria-hidden="true" />
      {STATUS_LABEL[status] || status}
    </span>
  );
}

export function statusLabel(status) {
  return STATUS_LABEL[status] || status;
}

export function FreshMeter({ intakeDate }) {
  const days = daysSince(intakeDate);
  let color = "#2f4a3a";
  let label = "Fresh";
  let dots = 5;
  if (days > 7) { color = "#a3402a"; label = "Aging fast"; dots = 1; }
  else if (days > 5) { color = "#8a5f1c"; label = "Use soon"; dots = 2; }
  else if (days > 3) { color = "#8a5f1c"; label = "Good"; dots = 3; }
  return (
    <span className="fresh-meter" title={`${days} days since intake`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <span
          key={i}
          className="fresh-dot"
          style={{ background: i < dots ? color : "#e5dccf" }}
        />
      ))}
      <span style={{ fontSize: 12, fontWeight: 550, color, marginLeft: 4 }}>
        {label} · {days}d
      </span>
    </span>
  );
}

/* Petalique flower mark — used on login, invoices and the public order form */
export function BloomMark({ size = 26, light = false }) {
  const petal = light ? "#ffffff" : "#7c222a";
  const heart = light ? "#e9c98f" : "#af7d2f";
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className="brand-mark" aria-hidden="true">
      {[0, 72, 144, 216, 288].map((r) => (
        <ellipse
          key={r}
          cx="24" cy="13" rx="7.5" ry="11"
          fill={petal} opacity={light ? 0.92 : 0.88}
          transform={`rotate(${r} 24 24)`}
        />
      ))}
      <circle cx="24" cy="24" r="5.5" fill={heart} />
    </svg>
  );
}

/* ---- dependency-free charts (server-rendered HTML, so labels stay crisp at any width) ---- */

const compact = (prefix, v) => {
  const n = Math.round(Number(v) || 0);
  return prefix + (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : n.toLocaleString("en-CA"));
};

export function BarChart({ data, height = 150, prefix = "$" }) {
  // data: [{ label, value }] — the last bar (usually "this period") is highlighted.
  const max = Math.max(1, ...data.map((d) => Number(d.value) || 0));
  const n = data.length;
  const showAll = n <= 8;
  return (
    <div className="chart" role="img">
      <div className="chart-plot" style={{ height }}>
        {data.map((d, i) => {
          const v = Number(d.value) || 0;
          const last = i === n - 1;
          return (
            <div className="chart-col" key={i} title={`${d.label}: ${prefix}${Math.round(v).toLocaleString("en-CA")}`}>
              {v > 0 && (showAll || last) && <span className="chart-val">{compact(prefix, v)}</span>}
              <span className={"chart-bar" + (last ? " is-now" : "")}
                style={{ height: `${Math.max(1.5, (v / max) * 100)}%`, animationDelay: `${i * 0.04}s` }} />
            </div>
          );
        })}
      </div>
      <div className="chart-labels">
        {data.map((d, i) => <span key={i}>{d.label}</span>)}
      </div>
    </div>
  );
}

export function RevExpChart({ data, height = 150 }) {
  // data: [{ label, rev, exp }] — paired bars: ribbon red = revenue, sand = expenses
  const max = Math.max(1, ...data.flatMap((d) => [Number(d.rev) || 0, Number(d.exp) || 0]));
  return (
    <div className="chart" role="img">
      <div className="chart-plot" style={{ height }}>
        {data.map((d, i) => {
          const rev = Number(d.rev) || 0;
          const exp = Number(d.exp) || 0;
          const money0 = (v) => "$" + Math.round(v).toLocaleString("en-CA");
          return (
            <div className="chart-col chart-pair" key={i}
              title={`${d.label} — revenue ${money0(rev)}, expenses ${money0(exp)}, profit ${money0(rev - exp)}`}>
              <span className="chart-bar is-now" style={{ height: `${Math.max(1.5, (rev / max) * 100)}%`, animationDelay: `${i * 0.04}s` }} />
              <span className="chart-bar is-exp" style={{ height: `${Math.max(1.5, (exp / max) * 100)}%`, animationDelay: `${i * 0.04 + 0.02}s` }} />
            </div>
          );
        })}
      </div>
      <div className="chart-labels">
        {data.map((d, i) => <span key={i}>{d.label}</span>)}
      </div>
    </div>
  );
}

const DONUT_COLORS = ["#7c222a", "#af7d2f", "#2f4a3a", "#c8848c", "#5a1c24", "#8f877d"];

export function Donut({ data, size = 132 }) {
  // data: [{ label, value }]
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const R = 42;
  const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 110 110" width={size} height={size} className="donut-ring">
        <circle cx="55" cy="55" r={R} fill="none" stroke="#ebe3d6" strokeWidth="13" />
        {data.map((d, i) => {
          const frac = d.value / total;
          const dash = `${frac * C} ${C}`;
          const offset = -acc * C;
          acc += frac;
          if (d.value === 0) return null;
          return (
            <circle
              key={i}
              cx="55" cy="55" r={R} fill="none"
              stroke={DONUT_COLORS[i % DONUT_COLORS.length]}
              strokeWidth="13"
              strokeDasharray={dash}
              strokeDashoffset={offset}
              strokeLinecap="butt"
              transform="rotate(-90 55 55)"
            >
              <title>{`${d.label}: ${d.value}`}</title>
            </circle>
          );
        })}
        <text x="55" y="53" textAnchor="middle" fontSize="19" fontWeight="500" fill="#1f2a23" className="donut-num">
          {data.reduce((s, d) => s + d.value, 0)}
        </text>
        <text x="55" y="67" textAnchor="middle" fontSize="7" fill="#8f877d" letterSpacing="1.2">
          TOTAL
        </text>
      </svg>
      <div className="legend">
        {data.map((d, i) => (
          <div className="legend-item" key={i}>
            <span className="dot" style={{ background: DONUT_COLORS[i % DONUT_COLORS.length], marginRight: 0 }} />
            <span>{d.label}</span>
            <strong style={{ marginLeft: "auto", paddingLeft: 10 }}>{d.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Leaderboard({ rows, valueKey = "value", labelKey = "label", fmt = money }) {
  const max = Math.max(1, ...rows.map((r) => Number(r[valueKey]) || 0));
  return (
    <div className="stack" style={{ gap: 8 }}>
      {rows.map((r, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{
            width: 22, height: 22, borderRadius: 99, flexShrink: 0,
            background: i === 0 ? "#f4e8d2" : "#ece6dc",
            color: i === 0 ? "#8a5f1c" : "#5f574f",
            display: "inline-flex", alignItems: "center", justifyContent: "center",
            fontSize: 11.5, fontWeight: 700,
          }}>
            {i + 1}
          </span>
          <span style={{ fontSize: 13.5, fontWeight: 550, minWidth: 90 }}>{r[labelKey]}</span>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
                width: `${((Number(r[valueKey]) || 0) / max) * 100}%`,
                animationDelay: `${i * 0.08}s`,
                background: i === 0 ? "#af7d2f" : undefined,
              }}
            />
          </div>
          <strong style={{ fontSize: 13, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>
            {fmt(r[valueKey])}
          </strong>
        </div>
      ))}
    </div>
  );
}

/* A gajra: a garland of jasmine buds strung on a drooping thread, with the odd
   marigold and rose bead. Used as the one decorative moment on the sign-in page
   and the customer order form. Pure SVG, deterministic, scales with its width. */
export function Garland({ width = 640, sag = 92, beads = 31, bud = "#fbf3ec", thread = "rgba(251,243,236,0.55)", accents = ["#e0a63b", "#e9b6b4"], className, animate = true }) {
  const P0 = [-12, 18], P1 = [width / 2, 18 + sag * 2], P2 = [width + 12, 18];
  const at = (t) => [0, 1].map((k) => (1 - t) * (1 - t) * P0[k] + 2 * (1 - t) * t * P1[k] + t * t * P2[k]);
  const pts = Array.from({ length: beads }, (_, i) => at(0.03 + (0.94 * i) / (beads - 1)));
  const low = at(0.5);
  const h = 18 + sag + 70;
  return (
    <svg className={className} viewBox={`0 0 ${width} ${h}`} width="100%" aria-hidden="true" focusable="false">
      <path d={`M${P0[0]},${P0[1]} Q${P1[0]},${P1[1]} ${P2[0]},${P2[1]}`} fill="none" stroke={thread} strokeWidth="1.4" />
      <path d={`M${low[0]},${low[1]} L${low[0]},${low[1] + 54}`} stroke={thread} strokeWidth="1.2" />
      {pts.map(([x, y], i) => {
        const tone = i % 6 === 3 ? accents[0] : i % 9 === 7 ? accents[1] : bud;
        return (
          <ellipse key={i} cx={x} cy={y} rx="5.6" ry="6.6" fill={tone}
            style={animate ? { animation: `bead-in 0.5s ${0.25 + i * 0.035}s cubic-bezier(.22,.61,.36,1) both`, transformOrigin: `${x}px ${y}px`, transformBox: "view-box" } : undefined} />
        );
      })}
      {[18, 32, 46].map((dy, i) => (
        <ellipse key={"t" + i} cx={low[0]} cy={low[1] + dy} rx={i === 2 ? 6.5 : 5} ry={i === 2 ? 8 : 6} fill={i === 2 ? accents[0] : bud}
          style={animate ? { animation: `bead-in 0.5s ${1.4 + i * 0.08}s cubic-bezier(.22,.61,.36,1) both`, transformOrigin: `${low[0]}px ${low[1] + dy}px`, transformBox: "view-box" } : undefined} />
      ))}
    </svg>
  );
}
