# Online signing and card payments (v7)

Clients sign a quote from its link and pay the deposit by card. The order is
created and booked when the deposit is paid. Invoice links can take the balance
by card the same way. Both are switched off until the owner turns them on in
**Settings → Payments**.

## What happens

1. The studio sends a quote. Its link (`/i/<token>`) shows the quote, the
   booking terms from Settings → Payments, a box for the client's full name, a
   tick box, and one button: "Sign and pay the $X deposit".
2. Signing records a row in `quote_signatures`: the typed name, the time, the
   IP address and browser, the email or phone the quote was addressed to, a
   copy of the booking terms, and a SHA-256 fingerprint of the quote's lines,
   tax, discount, deposit, event dates, booking steps and terms. The quote
   becomes **Signed**. These rows are never edited, except that erasing a
   customer blanks the name, IP address and browser.
3. The app opens a Stripe Checkout page for the deposit. The amount is worked
   out on the server from the saved quote, in CAD, card only. The client types
   their card on Stripe's page; card numbers never reach the app.
4. When Stripe confirms payment, the app records one card payment (keyed on
   Stripe's payment reference), marks the quote **Accepted**, and books the
   order on the board as confirmed, dated on the first event date. A quote from a
   sales deal books through the deal, so the deal is won and there is still one
   order.
5. The bell shows "Paid online", "Signed, deposit not paid" and "Changes asked
   for". The activity log names the client.

A quote with no deposit is booked as soon as it's signed. With card payments
off, a signed quote waits for the studio to collect the deposit the usual way.

If the studio changes a signed quote, it goes back to **Sent**, any open card
page for it is closed at Stripe, and the link asks the client to sign the new
version. Fixing contact details or the valid-until date doesn't count as a
change. Money already paid on an earlier version counts toward the new deposit.

When the quote is converted to an invoice, the deposit moves with it, so the
invoice link asks only for the balance.

## The balance on a booked quote (v8)

Once a quote is booked, its link shows what has been paid and, with card
payments on, a button to pay the balance. **Settings → Payments → When the
balance is due** sets how many days before the first event date the balance
falls due (blank: no due date). Balance reminders by email, before, on and after that date, are
in Settings → Emails, and stop as soon as the balance is paid. A quote that has
been converted to an invoice takes its balance through the invoice link
instead. A rented piece on the quote is checked again when the client signs:
if it was booked for those days in the meantime, signing is refused and the
client is asked to contact the studio.

## How payments are confirmed

- **Stripe's notification** (`POST /api/webhooks/stripe`): accepted only with a
  valid `Stripe-Signature` made with `STRIPE_WEBHOOK_SECRET`, at most five
  minutes old. Each event is handled once (`webhook_events`); a failure answers
  500 so Stripe sends it again. A test-mode event is ignored by a live app and
  the other way round.
- **The client landing back on the link** (`?paid=<session id>`): if the
  notification hasn't arrived yet, the app asks Stripe for that session with the
  secret key and records it. Recording is keyed on Stripe's reference, so the
  notification arriving afterwards changes nothing.
- The "thank you" page itself is never taken as proof of payment.
- Open card pages for the same amount are reused, so two taps can't make two
  payable pages. If a deposit is still paid twice, the activity log says to
  refund one.

Events the app listens for: `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, `checkout.session.expired` and
`charge.refunded`. Refunds are made in the Stripe dashboard; the app records
each one as a negative card payment, so the ledger and the order's payment
status stay right.

## Setting it up

1. Open a Stripe account for the business. Stripe gives test keys straight away;
   live keys come once the business details and payout bank are verified.
2. In Vercel → Settings → Environment Variables, add these as **Sensitive**:

   | Variable | Preview | Production |
   | --- | --- | --- |
   | `STRIPE_SECRET_KEY` | `sk_test_…` | `sk_live_…` (or a restricted `rk_live_…` key that can write Checkout Sessions) |
   | `STRIPE_WEBHOOK_SECRET` | `whsec_…` of the test-mode endpoint | `whsec_…` of the live endpoint |
   | `APP_URL` (optional) | | Your app's address, if it isn't the Vercel one |

3. In Stripe → Developers → Webhooks, add an endpoint for each mode. The address
   is shown in Settings → Payments: `https://<your app>/api/webhooks/stripe`,
   with the four events above. Copy its signing secret into
   `STRIPE_WEBHOOK_SECRET`.
4. Redeploy, then turn on signing and card payments in Settings → Payments and
   write your booking terms.
5. Optional: turn on receipts for successful payments in Stripe's customer email
   settings, so the client gets a receipt by email.

Preview deployments can only see their own webhook endpoint if Vercel's
deployment protection lets Stripe through. The app doesn't depend on it: the
return-to-link check records test payments on previews without the notification.

Settings → System warns when card payments are on without keys, when the
webhook secret is missing, when the live app has test keys, and when a preview
has live keys.

## Test mode and the shared database

The preview and the live app use the same database. Payments made in Stripe test
mode are saved with `livemode = false`, "(test)" in their reference, and a note
saying no real money moved. Delete them, and the test quotes, when you're done.

## Privacy

The privacy notice describes online signing and names Stripe once card payments
are on. A customer's information download includes `signatures.csv`. Erasing a
customer blanks the signer's name, IP address and browser on their signatures and
removes the typed name from the activity log; the time and fingerprint stay with
the financial records. Stripe notifications are deleted after 90 days.

## Files

| Part | Where |
| --- | --- |
| Stripe API and signature check (no Stripe library) | `lib/payments/stripe.js` |
| Amounts, fingerprint, what the link offers | `lib/payments/math.js` |
| Signing, checkout, recording payments and refunds | `lib/payments/flow.js` |
| Settings | `lib/payments/config.js`, `components/admin/PaymentsSettings.js` |
| Routes | `app/api/public/quotes/[token]/sign`, `app/api/public/quotes/[token]/changes`, `app/api/public/pay/[token]`, `app/api/webhooks/stripe` |
| The link page | `app/i/[token]/page.js`, `components/DocActions.js` |
| Schema | `lib/v7-schema.js` |
| Tests | `tests/payments.test.mjs` (checks the signature against Stripe's own library), `scripts/e2e-payments.mjs` with `scripts/stripe-mock.mjs` |

## E-signatures in Ontario

The Electronic Commerce Act, 2000 lets an electronic signature meet a signing
requirement, as long as it is reliably associated with the document. The
fingerprint, the stored copy of the terms and the time and network address are
that association. Have a lawyer review the booking terms; this file is not legal
advice.
