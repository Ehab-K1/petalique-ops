"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "../client";

const RULES = [
  ["same", "That day"],
  ["thursday_before", "The Thursday before"],
  ["friday_before", "The Friday before"],
  ["day_before", "The day before"],
  ["two_days_before", "Two days before"],
];

/* Settings → Online store: orders from the Shopify store land on the board by themselves. */
export default function ShopifySettings({ settings: initial, connection, webhookUrl, lastEvent, counts }) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [rules, setRules] = useState(initial.dateRules);
  const [cardField, setCardField] = useState(initial.cardField);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sample, setSample] = useState(null);
  const dirty = JSON.stringify(rules) !== JSON.stringify(s.dateRules) || cardField !== s.cardField;

  async function post(body) {
    setBusy(true);
    const res = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    return { ok: res.ok, d };
  }

  async function save(patch, ok) {
    const { ok: good, d } = await post({ shopify: patch });
    if (good) {
      setS(d.shopify);
      setRules(d.shopify.dateRules);
      setCardField(d.shopify.cardField);
      toast(ok);
      router.refresh();
      return;
    }
    toast(d.error || "Couldn't save. Try again.", "err");
  }

  async function addSample() {
    const { ok, d } = await post({ shopifySample: true });
    if (ok) {
      setSample(d.orderId);
      toast(`Sample order #${d.orderId} added`);
      router.refresh();
    } else toast(d.error || "Couldn't add the sample order.", "err");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast("Couldn't copy. Select the address and copy it.", "err");
    }
  }

  const ruleFor = (label) => rules[label.toLowerCase()] || "same";

  return (
    <>
      <section className="card admin-card">
        <div className="card-title">Orders from your online store</div>
        <div className="toggle-row">
          <div>
            <div className="toggle-name">Bring store orders onto the board</div>
            <div className="muted toggle-desc">
              Each order placed on your store lands in Orders within seconds: the buyer, the recipient, the day, the card message
              and what they bought, marked paid. A change or a cancellation in the store follows it here, except for anything your
              team has already changed in the app.
            </div>
          </div>
          <button type="button" role="switch" aria-checked={s.enabled} aria-label="Bring store orders onto the board"
            className={"switch" + (s.enabled ? " on" : "")} disabled={busy}
            onClick={() => save({ enabled: !s.enabled }, s.enabled ? "Store orders are no longer brought in" : "Store orders now come in by themselves")} />
        </div>
        <div className="toggle-row pay-toggle">
          <div>
            <div className="toggle-name">Record in-person sales too</div>
            <div className="muted toggle-desc">
              Sales rung up on Shopify POS at a pop-up or market are saved as picked-up orders, so Reports and the HST report
              count them. They never show up as work to do.
            </div>
          </div>
          <button type="button" role="switch" aria-checked={s.pos} aria-label="Record in-person sales too"
            className={"switch" + (s.pos ? " on" : "")} disabled={busy}
            onClick={() => save({ pos: !s.pos }, s.pos ? "In-person sales are left out" : "In-person sales are recorded")} />
        </div>
        {counts.orders > 0 && (
          <p className="admin-foot">
            {counts.orders} order{counts.orders === 1 ? "" : "s"} from the store so far.{" "}
            <Link className="link-green" href="/orders?filter=store">See them in Orders</Link>
          </p>
        )}
      </section>

      <div className="settings-split">
        <form className="card admin-card" onSubmit={(e) => { e.preventDefault(); save({ dateRules: rules, cardField }, "Saved"); }}>
          <div className="card-title">Which day each order goes on the board</div>
          <p className="settings-lede">
            Each product's date field has its own name on your store. Pick the day the work goes out for each one. The client's
            own date stays on the order as the event date, and Valentine's pieces take the day from their size option.
          </p>
          <div className="rule-list">
            {s.labels.map((label) => (
              <label className="rule-row" key={label}>
                <span>{label}</span>
                <select className="inline-select" value={ruleFor(label)}
                  onChange={(e) => setRules({ ...rules, [label.toLowerCase()]: e.target.value })}>
                  {RULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            ))}
          </div>
          <label className="field" style={{ marginTop: 14 }}>
            <span>Name of the card message field</span>
            <input value={cardField} maxLength={80} onChange={(e) => setCardField(e.target.value)} />
            <span className="field-hint">As it appears on your product pages. The app also recognises "gift message".</span>
          </label>
          <div className="form-foot">
            <span className={"form-state" + (dirty ? " dirty" : "")}>{dirty ? "Unsaved changes" : "Saved"}</span>
            <button className="btn" type="submit" disabled={busy || !dirty}>{busy ? "Saving…" : "Save"}</button>
          </div>
        </form>

        <aside className="card admin-card">
          <div className="card-title">Connection</div>
          <dl className="kv">
            <dt>Signing key</dt>
            <dd>
              {connection.hasSecret
                ? <span className="status st-active"><i />Set</span>
                : <span className="status st-fail"><i />SHOPIFY_WEBHOOK_SECRET missing</span>}
            </dd>
            <dt>Store</dt>
            <dd>{s.shop || <span className="muted">Known after the first order arrives</span>}</dd>
            <dt>Notifications</dt>
            <dd>
              <div className="muted">
                {lastEvent ? `Last one ${lastEvent.when}${lastEvent.error ? ` · it failed: ${lastEvent.error}` : ""}` : "None received yet."}
              </div>
            </dd>
            <dt>Address</dt>
            <dd>
              <code className="webhook-url">{webhookUrl}</code>
              <div><button type="button" className="link-btn" onClick={copy}>{copied ? "Copied" : "Copy address"}</button></div>
            </dd>
          </dl>
          <ol className="setup-steps">
            <li>In Shopify admin, open Settings, then Notifications, then Webhooks.</li>
            <li>Create three webhooks with this address and the JSON format: Order creation, Order update and Order cancellation.</li>
            <li>Under the list, Shopify shows the key your webhooks are signed with. Put it in Vercel as <code>SHOPIFY_WEBHOOK_SECRET</code> and redeploy.</li>
          </ol>
          <div className="form-foot" style={{ justifyContent: "flex-start" }}>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={addSample}>Add a sample store order</button>
            {sample && <Link className="link-green" href={`/orders/${sample}`}>Open it</Link>}
          </div>
          <p className="admin-foot">
            The sample is marked as a test, with a made-up buyer and recipient, so you can see what a store order looks like on the
            board. Delete it when you're done.
          </p>
        </aside>
      </div>
    </>
  );
}
