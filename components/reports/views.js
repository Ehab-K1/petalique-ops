/*
 * The report pages. Server components: each view gets its data already loaded.
 */
import Link from "next/link";
import { Fragment } from "react";
import { money, fmtDate } from "../ui";
import { Figure, TrendBars, InOutBars, ShareBars, WeekdayBars, Meter, Section, Delta, money0, pct, int } from "./kit";

const plural = (n, one, many) => `${int(n)} ${n === 1 ? one : many || one + "s"}`;
const cmp = (cur, prev) => (prev == null ? undefined : { cur, prev });

function HowCounted({ children }) {
  return (
    <details className="report-how">
      <summary>How these numbers are worked out</summary>
      <div>{children}</div>
    </details>
  );
}

/* ============================== Overview ============================== */

export function OverviewView({ d, P, C, finance }) {
  const { cur, prev } = d;
  const vs = C?.short;
  return (
    <>
      <div className="kpis report-figs">
        <Figure label="Sales" value={money0(cur.sales)} prev={cmp(cur.sales, prev?.sales)} vs={vs}
          note={P.running && cur.booked > cur.sales ? `${money0(cur.booked - cur.sales)} more booked` : null} />
        {finance && <Figure label="Money in" value={money0(cur.collected)} prev={cmp(cur.collected, prev?.collected)} vs={vs} />}
        {finance && <Figure label="Spent" value={money0(cur.spent)} prev={cmp(cur.spent, prev?.spent)} inverse vs={vs} />}
        {finance && (
          <Figure label="Profit" value={money0(cur.profit)} tone={cur.profit < 0 ? "bad" : undefined}
            prev={cmp(cur.profit, prev?.profit)} vs={vs}
            note={cur.margin != null ? `${pct(cur.margin)} of sales` : null} />
        )}
        <Figure label="Orders out" value={int(cur.orders)} prev={cmp(cur.orders, prev?.orders)} vs={vs}
          note={cur.orders ? `${money0(cur.aov)} each on average` : null} />
        <Figure label="New customers" value={int(cur.newCustomers)} prev={cmp(cur.newCustomers, prev?.newCustomers)} vs={vs}
          note={cur.returning ? `${cur.returning} came back` : null} />
      </div>

      <div className="report-split">
        <Section title="Sales over time" aside={<span className="muted">{P.granularity === "day" ? "By day" : P.granularity === "week" ? "By week" : "By month"}</span>}>
          <TrendBars buckets={d.series} compare={d.compareSeries} currentLabel={P.label} compareLabel={C?.fullLabel} />
        </Section>
        <Section title="In plain words">
          {d.highlights.length ? (
            <ul className="highlights">
              {d.highlights.map((h, i) => <li key={i}>{h}</li>)}
            </ul>
          ) : (
            <div className="empty" style={{ padding: "18px 0" }}>Once orders come in for this period, the main changes show up here.</div>
          )}
        </Section>
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <Section title="What sold" aside={<Link className="link-green" href={`/reports?${d.qs}&view=sales`}>Sales report</Link>}>
          <ShareBars rows={d.products} compareVs={!!C} limit={6}
            sub={(r) => plural(r.orders, "order")} empty="No orders went out in this period." />
        </Section>
        {finance ? (
          <Section title="Where the money went" aside={<Link className="link-green" href={`/reports?${d.qs}&view=pnl`}>Profit &amp; loss</Link>}>
            <ShareBars rows={d.spend} limit={6} sub={(r) => plural(r.n, "expense")} empty="No expenses logged in this period." />
          </Section>
        ) : (
          <Section title="Busiest days">
            <WeekdayBars days={d.weekdays} />
          </Section>
        )}
      </div>

      {finance && d.ar && (d.ar.invoiceTotal > 0 || d.ar.ordersDue > 0) && (
        <Section title="Owed to you right now" aside={<Link className="link-green" href={`/reports?${d.qs}&view=cash`}>Cash flow</Link>}>
          <div className="ladder">
            <div><div className="l-label">On open invoices</div><div className="l-value">{money0(d.ar.invoiceTotal)}</div><div className="l-note">{plural(d.ar.invoices.length, "invoice")}</div></div>
            <div><div className="l-label">Past due</div><div className="l-value" style={d.ar.overdue > 0 ? { color: "var(--bad)" } : undefined}>{money0(d.ar.overdue)}</div><div className="l-note">on invoices</div></div>
            <div><div className="l-label">Orders out, not paid</div><div className="l-value">{money0(d.ar.ordersDue)}</div><div className="l-note">no invoice sent</div></div>
            <div><div className="l-label">Upcoming, unpaid</div><div className="l-value">{money0(d.ar.ordersUpcoming)}</div><div className="l-note">balance on future orders</div></div>
          </div>
        </Section>
      )}

      <HowCounted>
        <p><strong>Sales</strong> are orders marked delivered or picked up, counted on their delivery date. <strong>Booked</strong> adds the orders still to go out.</p>
        {finance && <p><strong>Money in</strong> is payments received, on the date received. <strong>Spent</strong> is every expense logged, HST included. <strong>Profit</strong> is sales minus spent.</p>}
        <p><strong>New customers</strong> placed their first ever order in this period; <strong>came back</strong> means they had ordered before.</p>
      </HowCounted>
    </>
  );
}

/* ============================== Profit & loss ============================== */

function PnlRow({ line, months, prevTotal, kind = "line", showMonths, pctOf, whole }) {
  const f = (v) => fmtMoney(v, whole);
  return (
    <tr className={`pl-${kind}`}>
      <th scope="row">{line.label}</th>
      {showMonths && months.map((m) => <td key={m.key} className="num">{f(line.byMonth[m.key])}</td>)}
      <td className="num pl-total">
        {f(line.total)}
        {pctOf != null && <small className="pl-pct">{pct(pctOf)}</small>}
      </td>
      {prevTotal !== undefined && <td className="num pl-prev">{f(prevTotal)}</td>}
      {prevTotal !== undefined && <td className="num"><Delta cur={line.total} prev={prevTotal} inverse={kind === "cost"} /></td>}
    </tr>
  );
}
const fmtMoney = (v, whole = false) => {
  const x = Number(v) || 0;
  if (Math.abs(x) < (whole ? 0.5 : 0.005)) return "–";
  const d = whole ? 0 : 2;
  const s = Math.abs(x).toLocaleString("en-CA", { minimumFractionDigits: d, maximumFractionDigits: d });
  return x < 0 ? `(${s})` : s;
};

export function PnlView({ d, P, C }) {
  const { pl } = d;
  // twelve month columns leave no room for comparison columns; the strip above still compares
  const prev = pl.months.length > 6 ? null : d.prev;
  const months = pl.months;
  const showMonths = months.length > 1 && months.length <= 13;
  const whole = showMonths && months.length > 3;
  const prevBy = (lines, key) => {
    if (!prev) return undefined;
    const l = lines.find((x) => x.key === key);
    return l ? l.total : 0;
  };
  const cols = (showMonths ? months.length : 0) + 2 + (prev ? 2 : 0);
  const head = (label) => <tr className="pl-head"><th scope="rowgroup" colSpan={cols}>{label}</th></tr>;
  const cash = pl.basis === "cash";
  const share = (v) => (pl.totalIncome.total > 0 ? (v / pl.totalIncome.total) * 100 : null);
  return (
    <>
      <div className="kpis report-figs">
        <Figure label={cash ? "Money in" : "Sales"} value={money0(pl.totalIncome.total)} prev={cmp(pl.totalIncome.total, d.prev?.totalIncome.total)} vs={C?.short} />
        <Figure label="Cost of goods" value={money0(pl.totalCogs.total)} prev={cmp(pl.totalCogs.total, d.prev?.totalCogs.total)} inverse vs={C?.short}
          note={pl.cogsShare != null ? `${pct(pl.cogsShare)} of ${cash ? "money in" : "sales"}` : null} />
        <Figure label="Gross profit" value={money0(pl.gross.total)} prev={cmp(pl.gross.total, d.prev?.gross.total)} vs={C?.short}
          note={pl.grossMargin != null ? `${pct(pl.grossMargin)} margin` : null} />
        <Figure label="Running costs" value={money0(pl.totalOpex.total)} prev={cmp(pl.totalOpex.total, d.prev?.totalOpex.total)} inverse vs={C?.short} />
        <Figure label="Net profit" value={money0(pl.net.total)} tone={pl.net.total < 0 ? "bad" : "good"} prev={cmp(pl.net.total, d.prev?.net.total)} vs={C?.short}
          note={pl.netMargin != null ? `${pct(pl.netMargin)} margin` : null} />
      </div>

      <Section title="Profit and loss statement" aside={<span className="muted">{P.label}{cash ? ", by money received" : ", by orders out"}{whole ? ", whole dollars" : ""}</span>} className="pl-card">
        <div className="table-wrap">
          <table className="pl">
            <thead>
              <tr>
                <th />
                {showMonths && months.map((m) => <th key={m.key} className="num">{m.label}</th>)}
                <th className="num">{showMonths ? "Total" : P.label}</th>
                {prev && <th className="num">{C.short}</th>}
                {prev && <th className="num">Change</th>}
              </tr>
            </thead>
            <tbody>
              {head(cash ? "Money in, by how it was paid" : "Sales, by type of order")}
              {pl.incomeLines.length === 0 && <tr className="pl-line"><th scope="row" className="muted">Nothing yet</th><td colSpan={cols - 1} /></tr>}
              {pl.incomeLines.map((l) => <PnlRow key={l.key} line={l} months={months} showMonths={showMonths} prevTotal={prev ? prevBy(prev.incomeLines, l.key) : undefined} whole={whole} />)}
              <PnlRow line={pl.totalIncome} months={months} showMonths={showMonths} kind="sub" prevTotal={prev?.totalIncome.total} whole={whole} />

              {head("Cost of goods")}
              {pl.cogsLines.length === 0 && <tr className="pl-line"><th scope="row" className="muted">No flower or material costs logged</th><td colSpan={cols - 1} /></tr>}
              {pl.cogsLines.map((l) => <PnlRow key={l.key} line={l} months={months} showMonths={showMonths} kind="cost" prevTotal={prev ? prevBy(prev.cogsLines, l.key) : undefined} whole={whole} />)}
              <PnlRow line={pl.totalCogs} months={months} showMonths={showMonths} kind="sub" prevTotal={prev?.totalCogs.total} pctOf={share(pl.totalCogs.total)} whole={whole} />

              <PnlRow line={pl.gross} months={months} showMonths={showMonths} kind="key" prevTotal={prev?.gross.total} pctOf={pl.grossMargin} whole={whole} />

              {head("Running costs")}
              {pl.opexLines.length === 0 && <tr className="pl-line"><th scope="row" className="muted">No running costs logged</th><td colSpan={cols - 1} /></tr>}
              {pl.opexLines.map((l) => <PnlRow key={l.key} line={l} months={months} showMonths={showMonths} kind="cost" prevTotal={prev ? prevBy(prev.opexLines, l.key) : undefined} whole={whole} />)}
              <PnlRow line={pl.totalOpex} months={months} showMonths={showMonths} kind="sub" prevTotal={prev?.totalOpex.total} whole={whole} />

              <PnlRow line={pl.net} months={months} showMonths={showMonths} kind="net" prevTotal={prev?.net.total} pctOf={pl.netMargin} whole={whole} />
            </tbody>
          </table>
        </div>
      </Section>

      <HowCounted>
        <p>{cash
          ? "Money in is every payment received in the period, whatever order it was for."
          : "Sales are orders delivered or picked up in the period, grouped by the order's type."}{" "}
          Cost of goods is what was logged under Flowers &amp; stems and Materials &amp; supplies; everything else is a running cost.</p>
        <p>Expenses are counted as entered, HST included — the HST tab shows what can be claimed back. Brackets mean a loss.</p>
      </HowCounted>
    </>
  );
}

/* ============================== Sales ============================== */

export function SalesView({ d, P, C }) {
  const { cur, prev, quotes } = d;
  const vs = C?.short;
  return (
    <>
      <div className="kpis report-figs">
        <Figure label="Sales" value={money0(cur.sales)} prev={cmp(cur.sales, prev?.sales)} vs={vs} />
        <Figure label="Orders out" value={int(cur.orders)} prev={cmp(cur.orders, prev?.orders)} vs={vs} />
        <Figure label="Average order" value={money0(cur.aov)} prev={cmp(cur.aov, prev?.aov)} vs={vs} />
        <Figure label="Quotes won" value={quotes.winRate == null ? "—" : pct(quotes.winRate)}
          note={quotes.sent ? `${quotes.won} of ${quotes.won + quotes.lost} decided` : "No quotes sent"} />
        {P.running && <Figure label="Still to go out" value={money0(Math.max(0, cur.booked - cur.sales))} note={plural(Math.max(0, cur.bookedOrders - cur.orders), "order")} />}
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <Section title="By product">
          <ShareBars rows={d.products} compareVs={!!C} limit={10} sub={(r) => plural(r.orders, "order")} />
          <div className="muted" style={{ marginTop: 10 }}>An order with several products counts toward each of them.</div>
        </Section>
        <Section title="By type of order">
          <ShareBars rows={d.types} compareVs={!!C} sub={(r) => plural(r.orders, "order")} />
        </Section>
        <Section title="Where orders came from">
          <ShareBars rows={d.sources} compareVs={!!C} sub={(r) => plural(r.orders, "order")} />
        </Section>
        <Section title="Occasions">
          <ShareBars rows={d.occasions} compareVs={!!C} sub={(r) => plural(r.orders, "order")} />
        </Section>
        <Section title="Busiest days">
          <WeekdayBars days={d.weekdays} />
        </Section>
        <Section title="How far ahead people order">
          <ShareBars rows={d.lead} value="orders" fmt={(v) => plural(v, "order")} sub={(r) => money0(r.sales)} />
        </Section>
      </div>

      <Section title="Quotes" aside={<Link className="link-green" href="/invoices">Invoices &amp; quotes</Link>}>
        <div className="ladder">
          <div><div className="l-label">Sent</div><div className="l-value">{int(quotes.sent)}</div><div className="l-note">{money0(quotes.value)} quoted</div></div>
          <div><div className="l-label">Won</div><div className="l-value">{int(quotes.won)}</div><div className="l-note">{money0(quotes.wonValue)} accepted or ordered</div></div>
          <div><div className="l-label">Lost or expired</div><div className="l-value">{int(quotes.lost)}</div></div>
          <div><div className="l-label">Still open</div><div className="l-value">{int(quotes.open)}</div><div className="l-note">waiting on the customer</div></div>
        </div>
      </Section>

      <HowCounted>
        <p>Every figure here counts orders delivered or picked up in the period. Quotes count by the date they were issued; a quote is won when it's accepted or turned into an order.</p>
      </HowCounted>
    </>
  );
}

/* ============================== Customers ============================== */

export function CustomersView({ d, P, C }) {
  const { cur, prev, c } = d;
  const vs = C?.short;
  return (
    <>
      <div className="kpis report-figs">
        <Figure label="Customers who ordered" value={int(cur.active)} prev={cmp(cur.active, prev?.active)} vs={vs} />
        <Figure label="First-time customers" value={int(cur.newCustomers)} prev={cmp(cur.newCustomers, prev?.newCustomers)} vs={vs} />
        <Figure label="Came back" value={int(cur.returning)} prev={cmp(cur.returning, prev?.returning)} vs={vs} />
        <Figure label="Order more than once" value={pct(c.repeatShare)} note={`of ${plural(c.buyers, "customer")} ever`} />
        <Figure label="Average lifetime spend" value={money0(c.avgLifetime)} note={c.avgGap ? `back every ${Math.round(c.avgGap)} days, typically` : null} />
      </div>

      <div className="report-split">
        <Section title="Top customers this period">
          {c.top.length === 0 ? <div className="empty">No orders went out in this period.</div> : (
            <div className="table-wrap">
              <table className="dtable">
                <thead><tr><th>Customer</th><th className="num">Orders</th><th className="num">This period</th><th className="num">All time</th><th>Last order</th></tr></thead>
                <tbody>
                  {c.top.map((t, i) => (
                    <tr key={t.id || `n${i}`}>
                      <td>{t.id ? <Link className="link-green" href={`/customers/${t.id}`}>{t.name}</Link> : t.name}</td>
                      <td className="num">{t.orders}</td>
                      <td className="num"><strong>{money(t.sales)}</strong></td>
                      <td className="num">{t.lifetime ? money(t.lifetime) : "—"}</td>
                      <td>{fmtDate(t.last_order)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
        <Section title="Customer mix">
          <ShareBars rows={c.mix} sub={(r) => `${plural(r.customers, "customer")}, ${plural(r.orders, "order")}`} />
        </Section>
      </div>

      <Section title="Gone quiet — worth a call" aside={<Link className="link-green" href="/crm/retention">Win-back list</Link>}>
        {c.lapsed.length === 0 ? (
          <div className="empty" style={{ padding: "18px 0" }}>No regulars are overdue for an order right now.</div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="dtable">
                <thead><tr><th>Customer</th><th className="num">Orders</th><th className="num">Spent in all</th><th>Last order</th><th>Usually every</th><th>Phone</th></tr></thead>
                <tbody>
                  {c.lapsed.map((l) => (
                    <tr key={l.id}>
                      <td><Link className="link-green" href={`/customers/${l.id}`}>{l.name}</Link></td>
                      <td className="num">{l.orders}</td>
                      <td className="num"><strong>{money(l.lifetime)}</strong></td>
                      <td>{fmtDate(l.last)} <span className="muted">({l.daysSince} days)</span></td>
                      <td>{l.usualGap} days</td>
                      <td>{l.phone ? <a href={`tel:${l.phone}`}>{l.phone}</a> : <span className="muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {c.lapsedTotal > c.lapsed.length && <div className="muted" style={{ marginTop: 8 }}>Showing the {c.lapsed.length} who've spent the most, of {c.lapsedTotal}.</div>}
          </>
        )}
      </Section>

      <HowCounted>
        <p>A customer has <strong>gone quiet</strong> when they've ordered at least twice and it's now been more than one and a half times their usual gap between orders (and at least 60 days).</p>
        <p>Lifetime figures count every order ever delivered or picked up, not just this period.</p>
      </HowCounted>
    </>
  );
}

/* ============================== Operations ============================== */

const STATUS_WORDS = { pending: "Waiting to be confirmed", confirmed: "Confirmed", prepping: "Being made", out_for_delivery: "Out for delivery", ready_for_pickup: "Ready for pickup" };

export function OperationsView({ d, P }) {
  const o = d.ops;
  return (
    <>
      <div className="kpis report-figs">
        <Figure label="Orders out the door" value={int(o.fulfilled)} note={`${o.deliveries} delivered, ${o.pickups} picked up`} />
        <Figure label="Stems received" value={int(o.stems.received)} note={o.stems.cost ? `${money0(o.stems.cost)} at cost` : null} />
        <Figure label="Stems wasted" value={int(o.stems.wasted)} tone={o.stems.wasteRate > 15 ? "bad" : undefined}
          note={o.stems.wasteRate != null ? `${pct(o.stems.wasteRate)} of what came in${o.stems.wasteCost ? `, ${money0(o.stems.wasteCost)}` : ""}` : null} />
        <Figure label="Open orders now" value={int(o.pipeline.reduce((s, x) => s + x.orders, 0))} note={money0(o.pipeline.reduce((s, x) => s + x.value, 0))} />
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <Section title="Service">
          <div className="stack" style={{ gap: 18 }}>
            <Meter value={o.onTimeRate} label="Went out on or before the day promised"
              note={o.timed ? `Based on ${plural(o.timed, "order")} marked done in the app.` : "Counts from now on, as orders are marked delivered or picked up."} />
            <Meter value={o.proofRate} label="Have a delivery or pickup photo"
              note={o.fulfilled ? `${o.withProof} of ${plural(o.fulfilled, "order")}.` : null} />
          </div>
        </Section>
        <Section title="In the pipeline now" aside={<Link className="link-green" href="/orders">Orders</Link>}>
          {o.pipeline.length === 0 ? <div className="empty" style={{ padding: "18px 0" }}>Nothing open — every order is out the door.</div> : (
            <div className="statlist">
              {o.pipeline.map((x) => (
                <div className="statlist-row" key={x.status}>
                  <div><div className="sl-label">{STATUS_WORDS[x.status] || x.status}</div><div className="sl-sub">{money0(x.value)}</div></div>
                  <div className="sl-value">{x.orders}</div>
                </div>
              ))}
            </div>
          )}
        </Section>
        <Section title="Busiest days">
          <WeekdayBars days={d.weekdays} field="orders" fmt={(v) => plural(v, "order")} />
        </Section>
        <Section title="Who sent orders out">
          <ShareBars rows={o.workload} value="orders" fmt={(v) => plural(v, "order")} sub={(r) => money0(r.sales)} />
        </Section>
        <Section title="Stems wasted, by variety" aside={<Link className="link-green" href="/inventory">Inventory</Link>}>
          <ShareBars rows={o.waste} value="stems" fmt={(v) => plural(v, "stem")} sub={(r) => (r.cost ? money0(r.cost) : "")} empty="No stems marked as waste in this period." />
        </Section>
      </div>

      <HowCounted>
        <p><strong>On time</strong> compares the day an order was marked delivered or picked up with its delivery date. <strong>Stems</strong> count batches received in the period; wasted stems are what was left in a batch marked as waste.</p>
      </HowCounted>
    </>
  );
}

/* ============================== Cash flow ============================== */

export function CashView({ d, P }) {
  const f = d.flow;
  const ar = f.ar;
  return (
    <>
      <div className="kpis report-figs">
        <Figure label="Money in" value={money0(f.cashIn)} />
        <Figure label="Money out" value={money0(f.cashOut)} />
        <Figure label="Net cash" value={money0(f.net)} tone={f.net < 0 ? "bad" : "good"} />
        <Figure label="Owed on invoices" value={money0(ar.invoiceTotal)} tone={ar.overdue > 0 ? "bad" : undefined}
          note={ar.overdue > 0 ? `${money0(ar.overdue)} past due` : "none past due"} />
        <Figure label="Unpaid orders" value={money0(ar.ordersDue + ar.ordersUpcoming)} note={`${money0(ar.ordersDue)} already out`} />
      </div>

      <Section title="Money in and out">
        <InOutBars buckets={f.series} />
      </Section>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <Section title="How customers paid">
          <ShareBars rows={f.methods} value="total" sub={(r) => plural(r.n, "payment")} empty="No payments in this period." />
        </Section>
        <Section title="The next 30 days">
          <div className="statlist">
            <div className="statlist-row"><div><div className="sl-label">Expected in</div><div className="sl-sub">open invoices due, plus unpaid orders going out</div></div><div className="sl-value">{money0(f.next30.expectedIn)}</div></div>
            <div className="statlist-row"><div><div className="sl-label">Regular costs</div><div className="sl-sub">recurring expenses, a month's worth</div></div><div className="sl-value">{money0(f.next30.expectedOut)}</div></div>
            <div className="statlist-row"><div><div className="sl-label">Leaves</div></div><div className="sl-value" style={f.next30.net < 0 ? { color: "var(--bad)" } : { color: "var(--ok)" }}>{money0(f.next30.net)}</div></div>
          </div>
        </Section>
      </div>

      <Section title="Owed to you" aside={<span className="muted">as of today</span>}>
        <div className="aging">
          {[["current", "Not due yet"], ["d1_30", "1–30 days late"], ["d31_60", "31–60 days"], ["d61_90", "61–90 days"], ["d90p", "Over 90 days"]].map(([k, l]) => (
            <div key={k} className={"aging-cell" + (k !== "current" && ar.buckets[k] > 0 ? " late" : "")}>
              <div className="l-label">{l}</div>
              <div className="aging-val">{money0(ar.buckets[k])}</div>
            </div>
          ))}
        </div>
        {ar.invoices.length > 0 && (
          <div className="table-wrap" style={{ marginTop: 14 }}>
            <table className="dtable">
              <thead><tr><th>Invoice</th><th>Customer</th><th>Due</th><th className="num">Balance</th><th /></tr></thead>
              <tbody>
                {ar.invoices.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.number}</strong></td>
                    <td>{r.customer_id ? <Link className="link-green" href={`/customers/${r.customer_id}`}>{r.customer}</Link> : r.customer}</td>
                    <td>{r.due ? fmtDate(r.due) : "—"}{r.late > 0 && <span className="pill pill-rust" style={{ marginLeft: 8 }}>{r.late} days late</span>}</td>
                    <td className="num"><strong>{money(r.balance)}</strong></td>
                    <td className="num"><a className="btn btn-ghost btn-sm" href={`/i/${r.token}`} target="_blank" rel="noreferrer">View</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {ar.orders.length > 0 && (
        <Section title="Orders with money still owed" aside={<span className="muted">no invoice sent for these</span>}>
          <div className="table-wrap">
            <table className="dtable">
              <thead><tr><th>Order</th><th>Customer</th><th>Delivery</th><th className="num">Total</th><th className="num">Paid</th><th className="num">Owed</th></tr></thead>
              <tbody>
                {ar.orders.slice(0, 40).map((o) => (
                  <tr key={o.id}>
                    <td><Link className="link-green" href={`/orders/${o.id}`}>No. {o.id}</Link></td>
                    <td>{o.customer_name}</td>
                    <td>{fmtDate(o.delivery_date)}{o.done && <span className="pill pill-gray" style={{ marginLeft: 8 }}>out</span>}</td>
                    <td className="num">{money(o.total)}</td>
                    <td className="num">{money(o.paid)}</td>
                    <td className="num"><strong>{money(o.balance)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      <HowCounted>
        <p>Money in is payments by the date received; money out is expenses by their date. <strong>Owed to you</strong> is today's position whatever period is picked. Unpaid orders leave out any order that already has an invoice, so nothing is counted twice.</p>
      </HowCounted>
    </>
  );
}

/* ============================== HST ============================== */

export function HstView({ d, P, business }) {
  const h = d.hst;
  const owing = h.net >= 0;
  return (
    <>
      <div className="hst-intro">
        {business.hst_number
          ? <>HST registration <strong>{business.hst_number}</strong> · {P.label}</>
          : <>Add your HST number in <Link className="link-green" href="/settings?tab=business">Settings</Link> so it prints on invoices and here.</>}
      </div>

      <div className="kpis report-figs">
        <Figure label={h.store?.orders ? "Sales on invoices and the store, before tax" : "Sales on invoices, before tax"} value={money0(h.salesInvoiced)} note="return line 101" />
        <Figure label="HST you charged" value={money(h.collected)} note="line 103" />
        <Figure label="HST you paid on expenses" value={money(h.itc)} note="line 106, input tax credits" />
        <Figure label={owing ? "HST to send" : "HST coming back"} value={money(Math.abs(h.net))} tone={owing ? undefined : "good"} note="line 109" />
      </div>

      {(h.noTax.count > 0 || h.claimedNoReceipt.count > 0 || h.uninvoiced.orders > 0) && (
        <div className="stack" style={{ gap: 8, marginBottom: 18 }}>
          {h.noTax.count > 0 && (
            <div className="notice-line">
              <span>{plural(h.noTax.count, "expense")} ({money0(h.noTax.total)}) {h.noTax.count === 1 ? "has" : "have"} no HST entered. If HST was paid, adding it lowers what you send.</span>
              <Link className="link-btn" href="/expenses">Open expenses</Link>
            </div>
          )}
          {h.claimedNoReceipt.count > 0 && (
            <div className="notice-line">
              <span>{plural(h.claimedNoReceipt.count, "expense")} claiming {money(h.claimedNoReceipt.tax)} of HST {h.claimedNoReceipt.count === 1 ? "has" : "have"} no receipt photo. Keep receipts in case the CRA asks.</span>
              <Link className="link-btn" href="/expenses">Add receipts</Link>
            </div>
          )}
          {h.uninvoiced.orders > 0 && (
            <div className="notice-line quiet">
              <span>{plural(h.uninvoiced.orders, "order")} ({money0(h.uninvoiced.sales)}) went out without an invoice, so their HST isn't recorded here. If those prices included HST, it still needs to be reported.</span>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <Section title="HST charged, by invoice">
          {h.invoices.length === 0 && !h.store?.orders ? <div className="empty" style={{ padding: "18px 0" }}>No invoices issued in this period.</div> : (
            <div className="table-wrap">
              <table className="dtable compact">
                <thead><tr><th>Invoice</th><th>Date</th><th className="num">Before tax</th><th className="num">HST</th></tr></thead>
                <tbody>
                  {h.invoices.map((i) => (
                    <tr key={i.id}><td><strong>{i.number}</strong><div className="sub">{i.customer}</div></td><td>{fmtDate(i.date)}</td><td className="num">{money(i.net)}</td><td className="num">{money(i.tax)}</td></tr>
                  ))}
                  {h.store?.orders > 0 && (
                    <tr><td><strong>Online store</strong><div className="sub">{plural(h.store.orders, "order")}, tax from checkout</div></td><td>{P.label}</td><td className="num">{money(h.store.net)}</td><td className="num">{money(h.store.tax)}</td></tr>
                  )}
                </tbody>
                <tfoot><tr><th colSpan={2}>Total</th><td className="num"><strong>{money(h.salesInvoiced)}</strong></td><td className="num"><strong>{money(h.collected)}</strong></td></tr></tfoot>
              </table>
            </div>
          )}
        </Section>
        <Section title="HST paid, by expense">
          {h.expenses.filter((e) => e.tax_amount > 0).length === 0 ? <div className="empty" style={{ padding: "18px 0" }}>No HST entered on expenses in this period.</div> : (
            <div className="table-wrap">
              <table className="dtable compact">
                <thead><tr><th>Expense</th><th>Date</th><th className="num">Total</th><th className="num">HST</th></tr></thead>
                <tbody>
                  {h.expenses.filter((e) => e.tax_amount > 0).map((e) => (
                    <tr key={e.id}>
                      <td><strong>{e.vendor || e.description}</strong><div className="sub">{e.vendor ? e.description : ""}{!e.has_receipt && <span className="pill pill-gold" style={{ marginLeft: e.vendor ? 6 : 0 }}>no receipt</span>}</div></td>
                      <td>{fmtDate(e.expense_date)}</td><td className="num">{money(e.amount)}</td><td className="num">{money(e.tax_amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><th colSpan={3}>Total</th><td className="num"><strong>{money(h.itc)}</strong></td></tr></tfoot>
              </table>
            </div>
          )}
        </Section>
      </div>

      <HowCounted>
        <p>HST charged comes from invoices issued in the period (not drafts or voided ones) and from online store orders placed in the period, as the store worked it out at checkout, after refunds; test orders are left out. HST paid is what was entered on each expense. These figures are a starting point for your return — check them with your accountant before you file.</p>
      </HowCounted>
    </>
  );
}

/* ============================== Team ============================== */

export function TeamView({ d, P, canManageTeam }) {
  const t = d.team;
  const total = t.people.reduce((s, x) => s + x.sales, 0);
  return (
    <>
      <div className="kpis report-figs">
        <Figure label="Credited sales" value={money0(total)} note={t.unassigned.orders ? `${money0(t.unassigned.sales)} not credited to anyone` : "every order credited"} />
        <Figure label="Commission owed" value={money(t.commissionTotal)} note={P.label} />
        <Figure label="Deals won" value={int(t.people.reduce((s, x) => s + x.won, 0))} note={money0(t.people.reduce((s, x) => s + x.wonValue, 0))} />
        <Figure label="Follow-ups done" value={int(t.people.reduce((s, x) => s + x.tasksDone, 0))} note={`${int(t.people.reduce((s, x) => s + x.touches, 0))} calls, emails and visits logged`} />
      </div>

      <Section title="Who did what" aside={canManageTeam ? <Link className="link-green" href="/team">Set commission rates</Link> : null}>
        <div className="table-wrap">
          <table className="dtable">
            <thead>
              <tr>
                <th>Person</th><th className="num">Orders</th><th className="num">Sales</th><th className="num">Average</th>
                <th className="num">Rate</th><th className="num">Commission</th><th className="num">Deals won</th><th className="num">Logged</th><th className="num">Tasks done</th><th className="num">Quotes made</th>
              </tr>
            </thead>
            <tbody>
              {t.people.map((p) => (
                <tr key={p.id}>
                  <td><span className="cust-name"><span className="monogram">{(p.name || "?").slice(0, 1).toUpperCase()}</span><span><strong>{p.name}</strong><div className="sub">{p.role}{p.active ? "" : " · turned off"}</div></span></span></td>
                  <td className="num">{p.orders}</td>
                  <td className="num"><strong>{money(p.sales)}</strong></td>
                  <td className="num">{p.orders ? money0(p.aov) : "—"}</td>
                  <td className="num">{p.commissionPct ? `${p.commissionPct}%` : "—"}</td>
                  <td className="num"><strong>{p.commission ? money(p.commission) : "—"}</strong></td>
                  <td className="num">{p.won || "—"}</td>
                  <td className="num">{p.touches || "—"}</td>
                  <td className="num">{p.tasksDone || "—"}</td>
                  <td className="num">{p.docs || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {t.unassigned.orders > 0 && (
          <div className="muted" style={{ marginTop: 10 }}>
            {plural(t.unassigned.orders, "order")} ({money0(t.unassigned.sales)}) went out without anyone credited. Pick who sold it on the order to count it here.
          </div>
        )}
      </Section>

      <HowCounted>
        <p>Sales are credited to the person chosen on each order, counted when it's delivered or picked up. Commission is that person's rate times their credited sales. Deals won, logged outreach and finished tasks come from the Sales CRM.</p>
      </HowCounted>
    </>
  );
}

export { Fragment };
