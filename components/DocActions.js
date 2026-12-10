"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { money } from "@/lib/payments/format.js";

async function post(url, body) {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "No connection. Check your internet and try again." } };
  }
}

function ChangesForm({ token, business, onDone }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await post(`/api/public/quotes/${token}/changes`, { message: msg });
    setBusy(false);
    if (r.ok) { setSent(true); onDone?.(); }
    else setError(r.data.error || "Couldn't send. Try again.");
  }

  if (sent) return <p className="doc-act-done" role="status">Sent. {business} will get back to you about the changes.</p>;
  return (
    <form className="doc-changes" onSubmit={send}>
      <label className="field">
        <span>What would you like changed?</span>
        <textarea rows={4} value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={2000}
          placeholder="For example: swap the peonies for garden roses, or add two more centrepieces." />
      </label>
      {error && <p className="doc-act-error" role="alert">{error}</p>}
      <div className="doc-act-foot">
        <button className="btn btn-ghost" type="submit" disabled={busy || msg.trim().length < 3}>{busy ? "Sending…" : "Send to " + business}</button>
      </div>
    </form>
  );
}

/*
 * What a client can do on a quote or invoice link: sign, pay, ask for changes.
 * Every amount shown here came from the server; the server works it out again
 * before anything is charged.
 */
export default function DocActions({
  token, phase, fingerprint, deposit = 0, depositDue = null, balance = 0, cards = false, business = "the studio",
  hasTerms = false, needsResign = false, notice = "", paidText = "",
  paid = 0, balanceDue = "", canPayBalance = false, invoiceExists = false,
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [asking, setAsking] = useState(false);
  const [tries, setTries] = useState(0);

  // back from the card page before Stripe's confirmation arrived: look again shortly
  useEffect(() => {
    if (notice !== "confirming" || tries >= 12) return;
    const t = setTimeout(() => { setTries((n) => n + 1); router.refresh(); }, 2500);
    return () => clearTimeout(t);
  }, [notice, tries, router]);

  async function sign(e) {
    e.preventDefault();
    setError("");
    setStale(false);
    if (name.trim().length < 2) return setError("Type your full name to sign.");
    if (!agree) return setError("Tick the box to accept the quote.");
    setBusy(true);
    const r = await post(`/api/public/quotes/${token}/sign`, { name, agree, fingerprint });
    if (r.data.url) { window.location.assign(r.data.url); return; }
    setBusy(false);
    if (r.data.stale) setStale(true);
    if (!r.ok) { setError(r.data.error || "Couldn't sign. Try again."); if (r.data.signed) router.refresh(); return; }
    router.refresh();
  }

  async function pay() {
    setError("");
    setBusy(true);
    const r = await post(`/api/public/pay/${token}`, {});
    if (r.data.url) { window.location.assign(r.data.url); return; }
    setBusy(false);
    setError(r.data.error || "The card page couldn't open. Try again.");
  }

  // what's still owed on the deposit (less than the deposit when part was paid on an earlier version)
  const due = depositDue == null ? deposit : depositDue;
  const partly = due > 0 && due < deposit - 0.004;
  const cancelled = notice === "cancelled" && (phase === "pay" || phase === "pay_balance" || (phase === "booked" && canPayBalance));
  const cancelledLine = cancelled && <p className="doc-act-note">Payment cancelled. Nothing was charged.</p>;
  const errorLine = error && (
    <p className="doc-act-error" role="alert">
      {error}
      {stale && <> <button type="button" className="link-btn" onClick={() => window.location.reload()}>Reload</button></>}
    </p>
  );

  if (notice === "confirming") {
    return (
      <section className="doc-act no-print" aria-live="polite">
        <h3 className="doc-act-title">Payment received</h3>
        <p className="doc-act-lede">
          {tries < 12
            ? "Confirming it with the card processor. This page updates by itself in a few seconds."
            : "This is taking longer than usual. Your payment is safe: reload the page in a minute to see it confirmed."}
        </p>
      </section>
    );
  }

  if (phase === "sign") {
    const payNow = cards && due > 0;
    const label = payNow ? (partly ? `Sign and pay the ${money(due)} left` : `Sign and pay the ${money(due)} deposit`) : due > 0 ? "Sign the quote" : "Sign and book";
    let lede;
    if (needsResign) lede = `This quote changed after it was signed. Look over the new version, then sign again.${partly ? ` ${money(deposit - due)} of the ${money(deposit)} deposit is already paid.` : ""}`;
    else if (payNow) lede = `Sign below, then pay the ${money(due)} deposit by card. Your date is held once the deposit is paid.`;
    else if (deposit > 0) lede = `Sign below. ${business} will be in touch about the ${money(deposit)} deposit that holds your date.`;
    else lede = "Sign below to book.";
    return (
      <section className="doc-act no-print" id="sign">
        <h3 className="doc-act-title">{needsResign ? "Sign the updated quote" : "Accept this quote"}</h3>
        <p className="doc-act-lede">{lede}</p>
        <form onSubmit={sign} noValidate>
          <label className="sig-field">
            <span>Your full name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} required
              aria-describedby="sig-hint" />
          </label>
          <p className="sig-hint" id="sig-hint">Typing your name here is your signature.</p>
          <label className="check-row doc-agree">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            <span>I accept this quotation{hasTerms ? " and the booking terms above" : ""}.</span>
          </label>
          {errorLine}
          <div className="doc-act-foot">
            <button className="btn doc-act-main" type="submit" disabled={busy}>{busy ? (payNow ? "Opening the card page…" : "Signing…") : label}</button>
            {!asking && <button type="button" className="link-btn" onClick={() => setAsking(true)}>Ask for changes instead</button>}
          </div>
          {payNow && <p className="doc-act-fine">You pay on Stripe's secure page. Your card number never reaches {business}.</p>}
        </form>
        {asking && <ChangesForm token={token} business={business} />}
      </section>
    );
  }

  if (phase === "pay") {
    return (
      <section className="doc-act no-print" id="sign">
        <h3 className="doc-act-title">Pay the deposit to hold your date</h3>
        <p className="doc-act-lede">
          {partly
            ? `You've signed. ${money(deposit - due)} of the ${money(deposit)} deposit is paid; your date is held once the rest is paid.`
            : `You've signed. Your date is held once the ${money(deposit)} deposit is paid.`}
        </p>
        {cancelledLine}
        {errorLine}
        <div className="doc-act-foot">
          <button className="btn doc-act-main" type="button" onClick={pay} disabled={busy}>{busy ? "Opening the card page…" : partly ? `Pay the ${money(due)} left` : `Pay the ${money(deposit)} deposit`}</button>
          {!asking && <button type="button" className="link-btn" onClick={() => setAsking(true)}>Ask for changes</button>}
        </div>
        <p className="doc-act-fine">You pay on Stripe's secure page. Your card number never reaches {business}.</p>
        {asking && <ChangesForm token={token} business={business} />}
      </section>
    );
  }

  if (phase === "awaiting") {
    return (
      <section className="doc-act no-print">
        <h3 className="doc-act-title">Signed, thank you</h3>
        <p className="doc-act-lede">{business} will be in touch about the {money(deposit)} deposit that holds your date.</p>
      </section>
    );
  }

  if (phase === "booked") {
    const owing = balance > 0.004;
    const paidLine = paid > 0.004 ? ` ${money(paid)} paid so far.` : paidText ? ` ${paidText}` : "";
    const dueWords = balanceDue ? `due by ${balanceDue}` : "due closer to the date";
    if (!owing || invoiceExists) {
      return (
        <section className="doc-act doc-act-booked no-print" aria-live="polite">
          <h3 className="doc-act-title">{owing ? "Booked" : paid > 0.004 ? "Booked and paid in full" : "Booked"}</h3>
          <p className="doc-act-lede">
            {notice === "paid" ? "Thank you. " : ""}Your date is held.
            {owing ? " The balance is on your invoice from " + business + "." : paid > 0.004 ? " Nothing more to pay." : ""}
          </p>
        </section>
      );
    }
    return (
      <section className={"doc-act no-print" + (canPayBalance ? "" : " doc-act-booked")} id="pay" aria-live="polite">
        <h3 className="doc-act-title">Booked</h3>
        <p className="doc-act-lede">{notice === "paid" ? "Thank you. " : ""}Your date is held.{paidLine}</p>
        <div className="doc-balance">
          <span>Balance</span>
          <strong>{money(balance)}</strong>
          <span className="doc-balance-due">{dueWords}</span>
        </div>
        {canPayBalance ? (
          <>
            {cancelledLine}
            {errorLine}
            <div className="doc-act-foot">
              <button className="btn doc-act-main" type="button" onClick={pay} disabled={busy}>{busy ? "Opening the card page…" : `Pay the ${money(balance)} balance`}</button>
            </div>
            <p className="doc-act-fine">You pay on Stripe's secure page. Your card number never reaches {business}.</p>
          </>
        ) : (
          <p className="doc-act-fine">{business} will be in touch about paying the balance.</p>
        )}
      </section>
    );
  }

  if (phase === "pay_balance") {
    return (
      <section className="doc-act no-print" id="pay">
        <h3 className="doc-act-title">Pay by card</h3>
        <p className="doc-act-lede">{money(balance)} left to pay on this invoice.</p>
        {cancelledLine}
        {errorLine}
        <div className="doc-act-foot">
          <button className="btn doc-act-main" type="button" onClick={pay} disabled={busy}>{busy ? "Opening the card page…" : `Pay the ${money(balance)} balance`}</button>
        </div>
        <p className="doc-act-fine">You pay on Stripe's secure page. Your card number never reaches {business}.</p>
      </section>
    );
  }

  if (phase === "paid" && notice === "paid") {
    return (
      <section className="doc-act doc-act-booked no-print" aria-live="polite">
        <h3 className="doc-act-title">Paid in full</h3>
        <p className="doc-act-lede">Thank you. Your payment is recorded.</p>
      </section>
    );
  }

  if (phase === "expired") {
    return (
      <section className="doc-act no-print">
        <h3 className="doc-act-title">This quote has expired</h3>
        <p className="doc-act-lede">Contact {business} for an updated quote.</p>
      </section>
    );
  }

  return null;
}
