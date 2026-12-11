import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KINDS, DEFAULT_TEMPLATES, VAR_HELP, mergeEmails, fill, renderEmail, reminderStage, firstName, sampleVars,
} from "../lib/email/templates.js";
import { balanceDueFor, linkState } from "../lib/payments/math.js";
import { mergePayments } from "../lib/payments/config.js";

const business = { name: "Pétalique Flora", email: "hello@petalique.test", phone: "905-555-0199", address: "Mississauga, ON" };

test("email settings are cleaned: bad addresses, plain links and unknown emails are dropped", () => {
  const s = mergeEmails({
    enabled: 1, fromAddress: "not an address", replyTo: "Hello@Petalique.test ", reviewUrl: "http://g.page/x",
    dailyLimit: 3, reminders: { before: 90, after: -4 }, off: ["review", "nope"],
    templates: { booked: { subject: "Booked\nnow", body: "  Hi  " }, junk: { subject: "x" } },
  });
  assert.equal(s.enabled, true);
  assert.equal(s.fromAddress, "");
  assert.equal(s.replyTo, "hello@petalique.test");
  assert.equal(s.reviewUrl, "", "only https links");
  assert.equal(s.dailyLimit, 10);
  assert.deepEqual(s.reminders, { before: 30, onDay: true, after: 0 });
  assert.deepEqual(s.off, ["review"]);
  assert.deepEqual(Object.keys(s.templates), ["booked"]);
  assert.equal(s.templates.booked.subject, "Booked now");
  assert.equal(s.templates.booked.body, "Hi");
  assert.equal(mergeEmails(null).enabled, false);
});

test("a line made only of empty placeholders disappears; text around a placeholder stays", () => {
  const out = fill("Hi {first_name},\n\n{sign_line}\n\nHere's your quote{for_event}.\n\n{balance_line}", {
    first_name: "Amira", sign_line: "", for_event: "", balance_line: "",
  });
  assert.equal(out, "Hi Amira,\n\nHere's your quote.");
});

test("every email's default wording only uses words the editor explains, and the sample fills them all", () => {
  for (const [kind, k] of Object.entries(KINDS)) {
    const used = [...`${DEFAULT_TEMPLATES[kind].subject}\n${DEFAULT_TEMPLATES[kind].body}`.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]);
    for (const v of used) assert.ok(k.vars.includes(v), `${kind} uses {${v}} but doesn't list it`);
    const sample = sampleVars(kind, "https://app.test", { reviewUrl: "https://g.page/r/abc/review" });
    for (const v of k.vars) {
      assert.ok(VAR_HELP[v], `{${v}} has no help text`);
      if (v !== "business") assert.ok(v in sample, `the sample for ${kind} has no {${v}}`);
    }
  }
});

test("an email renders a subject, a plain-text body with the studio's details, and HTML with a button", () => {
  const settings = mergeEmails({});
  const vars = sampleVars("booked", "https://app.test/i/tok", settings);
  const mail = renderEmail({ kind: "booked", settings, vars, business });
  assert.equal(mail.subject, "You're booked for Saturday, June 13");
  assert.match(mail.text, /^Hi Amira,/);
  assert.match(mail.text, /Thank you for choosing Pétalique Flora\./);
  assert.match(mail.text, /905-555-0199/);
  assert.match(mail.text, /Mississauga, ON/);
  assert.match(mail.html, /href="https:\/\/app\.test\/i\/tok"[^>]*>Your booking<\/a>/);
  assert.match(mail.html, />Pétalique</);
  assert.match(mail.html, />Flora</, "the second word of the name sits under the first, as on the invoices");
  assert.doesNotMatch(mail.html, /Stop review requests/);
});

test("what a client typed can't become HTML in an email", () => {
  const settings = mergeEmails({});
  const mail = renderEmail({ kind: "inquiry", settings, vars: { first_name: "<img src=x onerror=alert(1)>", items: "Roses & <b>peonies</b>", for_date: "" }, business });
  assert.doesNotMatch(mail.html, /<img src=x/);
  assert.match(mail.html, /&lt;img src=x/);
  assert.match(mail.html, /Roses &amp; &lt;b&gt;peonies/);
});

test("a review request carries a way to stop them, in the text and the HTML", () => {
  const settings = mergeEmails({ reviewUrl: "https://g.page/r/abc/review" });
  const mail = renderEmail({ kind: "review", settings, vars: sampleVars("review", "https://app.test", settings), business, unsubscribeUrl: "https://app.test/u/12.abc" });
  assert.match(mail.html, /href="https:\/\/g\.page\/r\/abc\/review"[^>]*>Leave a review</);
  assert.match(mail.html, /href="https:\/\/app\.test\/u\/12\.abc"/);
  assert.match(mail.text, /Stop review requests and offers: https:\/\/app\.test\/u\/12\.abc/);
});

test("the studio's own wording replaces ours, and an empty field falls back to ours", () => {
  const settings = mergeEmails({ templates: { quote_sent: { subject: "Your florals, {first_name}", body: "" } } });
  const mail = renderEmail({ kind: "quote_sent", settings, vars: sampleVars("quote_sent", "https://x.test", settings), business });
  assert.equal(mail.subject, "Your florals, Amira");
  assert.match(mail.text, /Here's your quote for Saturday, June 13, 2026\./);
});

test("balance reminders: before from N days out, on the day, after once in a three-day window", () => {
  const r = { before: 7, onDay: true, after: 2 };
  const due = "2026-06-01";
  assert.equal(reminderStage(due, "2026-05-24", r), "", "8 days before: not yet");
  assert.equal(reminderStage(due, "2026-05-25", r), "before");
  assert.equal(reminderStage(due, "2026-05-31", r), "before");
  assert.equal(reminderStage(due, "2026-06-01", r), "due");
  assert.equal(reminderStage(due, "2026-06-02", r), "", "1 day late: give it a day");
  assert.equal(reminderStage(due, "2026-06-03", r), "after");
  assert.equal(reminderStage(due, "2026-06-05", r), "after");
  assert.equal(reminderStage(due, "2026-06-06", r), "", "the after window closes");
  assert.equal(reminderStage(due, "2026-06-01", { ...r, onDay: false }), "");
  assert.equal(reminderStage(due, "2026-06-03", { ...r, after: 0 }), "", "after = 0 means none");
  assert.equal(reminderStage("", "2026-06-01", r), "");
});

test("a booking's balance is due N days before its first event day; an invoice uses its own due date", () => {
  assert.equal(balanceDueFor({ kind: "quote", event_date: "Saturday, June 13, 2026" }, 14), "2026-05-30");
  assert.equal(balanceDueFor({ kind: "quote", event_date: "Aug 7 & Aug 8, 2026" }, 0), "2026-08-07");
  assert.equal(balanceDueFor({ kind: "quote", event_date: "2026-03-02" }, 7), "2026-02-23");
  assert.equal(balanceDueFor({ kind: "quote", event_date: "Saturday, June 13, 2026" }, null), "", "no rule, no due date");
  assert.equal(balanceDueFor({ kind: "quote", event_date: "sometime in June" }, 14), "", "no clear date, no due date");
  assert.equal(balanceDueFor({ kind: "invoice", due_date: "2026-07-01", event_date: "Saturday, June 13, 2026" }, 14), "2026-07-01");
  assert.equal(mergePayments({ balanceDays: "14" }).balanceDays, 14);
  assert.equal(mergePayments({ balanceDays: "" }).balanceDays, null);
  assert.equal(mergePayments({ balanceDays: 400 }).balanceDays, null);
  assert.equal(mergePayments({}).balanceDays, null);
});

test("a booked quote shows what's left, and offers to pay it only with cards on and no invoice for it", () => {
  const inv = { kind: "quote", status: "accepted", items: [{ qty: 1, price: 1000 }], tax_rate: 13, deposit_pct: 30 };
  const base = { inv, today: "2026-05-01", abilities: { signing: true, cards: true }, paidOnDoc: 339, balanceDue: "2026-05-30" };
  const s = linkState(base);
  assert.equal(s.phase, "booked");
  assert.equal(s.balance, 791);
  assert.equal(s.paid, 339);
  assert.equal(s.balanceDue, "2026-05-30");
  assert.equal(s.canPayBalance, true);
  assert.equal(linkState({ ...base, abilities: { signing: true, cards: false } }).canPayBalance, false);
  const invoiced = linkState({ ...base, invoiceExists: true });
  assert.equal(invoiced.canPayBalance, false);
  assert.equal(invoiced.invoiceExists, true);
  const paidUp = linkState({ ...base, paidOnDoc: 1130 });
  assert.equal(paidUp.balance, 0);
  assert.equal(paidUp.canPayBalance, false);
});

test("a time ending a sentence doesn't get two full stops, and the button can say something else", () => {
  const settings = mergeEmails({});
  const mail = renderEmail({ kind: "delivered", settings, vars: { first_name: "Dana", to_recipient: "", delivered_when: "today at 4:27 p.m.", photo_line: "" }, business });
  assert.match(mail.text, /delivered today at 4:27 p\.m\.\n/);
  assert.doesNotMatch(mail.text, /p\.m\.\./);
  const r = renderEmail({ kind: "balance_due", settings, vars: { ...sampleVars("balance_due", "https://x.test/i/t", settings) }, business, button: "Your booking" });
  assert.match(r.html, />Your booking<\/a>/);
  assert.doesNotMatch(r.html, /Pay the balance<\/a>/);
});

test("first names for a greeting", () => {
  assert.equal(firstName("Amira Khan"), "Amira");
  assert.equal(firstName("  "), "there");
  assert.equal(firstName("Erased"), "there", "an erased customer isn't greeted as 'Erased'");
});
