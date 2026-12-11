"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "../client";

const MODE_WORDS = {
  live: ["Live", "st-active", "Real cards are charged and paid out to your bank."],
  test: ["Test mode", "st-warn", "Use Stripe's test card 4242 4242 4242 4242. No real money moves."],
  unknown: ["Key not recognised", "st-fail", "STRIPE_SECRET_KEY should start with sk_live_ or sk_test_."],
  off: ["Not connected", "st-off", "Add your Stripe keys in Vercel to take cards."],
};

/* "Dec 9, 2026" from YYYY-MM-DD */
function day(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/* Settings → Payments: online signing, card payments through Stripe, and the booking terms clients sign. */
export default function PaymentsSettings({ settings: initial, stripe, webhookUrl, lastEvent }) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [terms, setTerms] = useState(initial.terms);
  const [days, setDays] = useState(initial.balanceDays === null || initial.balanceDays === undefined ? "" : String(initial.balanceDays));
  const savedDays = s.balanceDays === null || s.balanceDays === undefined ? "" : String(s.balanceDays);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const dirty = terms !== s.terms;

  async function save(patch, ok) {
    setBusy(true);
    const res = await fetch("/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ payments: patch }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) {
      setS(d.payments);
      setTerms(d.payments.terms);
      setDays(d.payments.balanceDays === null ? "" : String(d.payments.balanceDays));
      toast(ok);
      router.refresh();
      return true;
    }
    toast(d.error || "Couldn't save. Try again.", "err");
    return false;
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

  const [modeWord, modeClass, modeDesc] = MODE_WORDS[stripe.mode] || MODE_WORDS.off;
  const cardsBlocked = !stripe.ready;

  return (
    <>
      <section className="card admin-card">
        <div className="card-title">On the quote link</div>
        <div className="toggle-row">
          <div>
            <div className="toggle-name">Let clients sign quotes online</div>
            <div className="muted toggle-desc">
              A sent quote shows a box for the client's full name and a tick box. Their typed name, the time, their IP address
              and a fingerprint of the exact quote are kept as the signature. A quote with no deposit is booked as soon as it's signed.
            </div>
          </div>
          <button type="button" role="switch" aria-checked={s.signing} aria-label="Let clients sign quotes online"
            className={"switch" + (s.signing ? " on" : "")} disabled={busy}
            onClick={() => save({ signing: !s.signing }, s.signing ? "Online signing is off" : "Clients can now sign quotes online")} />
        </div>
        <div className="toggle-row pay-toggle">
          <div>
            <div className="toggle-name">Take deposits and balances by card</div>
            <div className="muted toggle-desc">
              After signing, the client pays the quote's deposit on Stripe's secure page; the order is created and booked when it's paid.
              Invoice links get a "Pay the balance" button. Stripe's standard Canadian card rate is 2.9% + $0.30 per payment, taken before the payout.
            </div>
            {cardsBlocked && <div className="admin-foot warn-line">Needs the Stripe keys first (see Connection below).</div>}
          </div>
          <button type="button" role="switch" aria-checked={s.cards} aria-label="Take deposits and balances by card"
            className={"switch" + (s.cards ? " on" : "")} disabled={busy || (cardsBlocked && !s.cards)}
            onClick={() => save({ cards: !s.cards }, s.cards ? "Card payments are off" : "Clients can now pay by card")} />
        </div>
        <form className="toggle-row pay-toggle balance-rule" onSubmit={(e) => {
          e.preventDefault();
          save({ balanceDays: days.trim() === "" ? null : days }, days.trim() === "" ? "No balance due date" : `The balance is due ${days} days before the event`);
        }}>
          <div>
            <div className="toggle-name">When the balance is due</div>
            <div className="muted toggle-desc">
              Counted back from the first event day on the quote. A booked quote's link shows the balance and this date, with a
              Pay button when cards are on, and Settings → Emails sends reminders before it. Leave it empty for no due date.
            </div>
          </div>
          <div className="balance-rule-input">
            <label className="inline-field">
              <input type="number" inputMode="numeric" min={0} max={120} value={days} onChange={(e) => setDays(e.target.value)}
                aria-label="Days before the first event day" placeholder="14" />
              <span>days before</span>
            </label>
            <button className="btn btn-ghost btn-sm" type="submit" disabled={busy || days.trim() === savedDays}>Save</button>
          </div>
        </form>
      </section>

      <div className="settings-split">
        <form className="card admin-card" onSubmit={(e) => { e.preventDefault(); save({ terms }, "Booking terms saved"); }}>
          <div className="card-title">Booking terms</div>
          <p className="settings-lede">
            Shown above the signature box, in your own words: what the deposit secures, when it's refundable, changes and
            cancellations, delivery and set-up. Each signature keeps a copy of the terms as they were, so changing them later
            doesn't change what past clients agreed to. Anyone who has signed but not yet paid is asked to sign the new terms.
          </p>
          <label className="field">
            <span>Terms</span>
            <textarea rows={9} value={terms} onChange={(e) => setTerms(e.target.value)} maxLength={6000}
              placeholder={"Your deposit secures your date and is non-refundable after …\nChanges to the order can be made until …\nThe balance is due …"} />
            <span className="field-hint">One paragraph per line. Have a lawyer look these over before you rely on them.</span>
          </label>
          <div className="form-foot">
            <span className={"form-state" + (dirty ? " dirty" : "")}>
              {dirty ? "Unsaved changes" : s.termsUpdatedOn ? `Last changed ${day(s.termsUpdatedOn)}` : "No terms yet"}
            </span>
            <button className="btn" type="submit" disabled={busy || !dirty}>{busy ? "Saving…" : "Save"}</button>
          </div>
        </form>

        <aside className="card admin-card">
          <div className="card-title">Connection</div>
          <dl className="kv">
            <dt>Stripe</dt>
            <dd><span className={"status " + modeClass}><i />{modeWord}</span><div className="muted">{modeDesc}</div></dd>
            <dt>Notifications</dt>
            <dd>
              {stripe.hasWebhookSecret ? <span className="status st-active"><i />Secret set</span> : <span className="status st-fail"><i />STRIPE_WEBHOOK_SECRET missing</span>}
              <div className="muted">
                {lastEvent
                  ? `Last one ${lastEvent.when}${lastEvent.error ? ` · it failed: ${lastEvent.error}` : ""}`
                  : "None received yet."}
              </div>
            </dd>
            <dt>Endpoint</dt>
            <dd>
              <code className="webhook-url">{webhookUrl}</code>
              <div><button type="button" className="link-btn" onClick={copy}>{copied ? "Copied" : "Copy address"}</button></div>
            </dd>
          </dl>
          <p className="admin-foot">
            In Stripe → Developers → Webhooks, add this address with the events <code>checkout.session.completed</code>,{" "}
            <code>checkout.session.expired</code> and <code>charge.refunded</code>. Refunds are made in Stripe; the app records them by itself.
          </p>
          {stripe.mode === "test" && (
            <p className="admin-foot warn-line">
              Test payments are saved in Payments marked "(test)". The preview and the live app share one database, so delete them
              when you're done testing.
            </p>
          )}
        </aside>
      </div>
    </>
  );
}
