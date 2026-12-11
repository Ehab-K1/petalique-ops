# Security and privacy

How the studio app protects sign-ins and the information it holds, which rules
each piece follows, and what to do when something goes wrong. Written for the
owner and whoever runs the app after them.

The sign-in rules follow NIST SP 800-63B-4 (the US government's digital identity
guideline, widely used as the industry baseline) and the OWASP Authentication and
Session Management cheat sheets. The privacy tools follow PIPEDA, the federal
privacy law that applies to private businesses in Ontario, and CASL for marketing
email. None of this is legal advice: have a lawyer read the public privacy notice
before relying on it.

## Signing in

**Passwords**

- At least 15 characters, or 8 for anyone with two-step sign-in on; up to 128.
  No forced mixes of symbols and numbers, and no forced expiry: length is what
  makes a password hard to guess, and a phrase like "peonies for june weddings"
  is both long and easy to remember.
- Refused: the most common passwords, patterns (`aaaa…`, `abcd…`, `1234…`),
  numbers only, a common word with digits added (`Summer2026!`), passwords built
  from the person's name, email or the studio's name, and any password found in
  a known data breach. The breach check asks Have I Been Pwned with only the
  first 5 characters of the password's SHA-1 hash, so the password never leaves
  the server. If that service can't be reached, the local checks still apply.
- Stored only as bcrypt hashes (cost 12). Older, weaker hashes are upgraded the
  next time the person signs in.
- A password an admin sets (for a new person, or a reset) is temporary: the
  person chooses their own at their next sign-in. So does anyone still on the
  starting password the app was installed with.

**Two-step sign-in**

- After the password, a 6-digit code from an authenticator app (Google
  Authenticator, Microsoft Authenticator, 1Password, Passwords on iPhone). Codes
  follow RFC 6238: they change every 30 seconds, one step of clock drift is
  allowed either way, and each code is accepted once.
- Settings → Security decides who must use it: nobody, admins (the default),
  admins and managers, or everyone. Anyone else can turn it on under Your account.
  People it's required for set it up during their next sign-in.
- The authenticator keys are encrypted in the database (AES-256-GCM, with a key
  derived from `SESSION_SECRET`).
- Ten single-use recovery codes are shown once when it's turned on. Only their
  hashes are stored. Your account can make a new set (password needed) or move
  two-step to a new phone (password plus a code, or a recovery code if the old
  phone is gone).
- Turning it on, or moving it to a new phone, signs out every other device.

**Wrong guesses**

- 8 wrong passwords for one email from one network in 15 minutes locks that
  combination for 15 minutes, even if the next try is right. 40 misses from one
  network, or 40 for one email across networks, are blocked as well. The person
  can still sign in from elsewhere, and once signed in can still change their
  password or two-step settings.
- 6 wrong two-step codes for one person in 15 minutes pauses code entry for
  15 minutes, so the 1-in-a-million guess can't be repeated at speed.
- An unknown email and a wrong password get the same answer and take the same
  time, so the sign-in form can't be used to find out who works at the studio.

**Sessions**

- Kept on the server. The browser holds a random 256-bit token plus a signature;
  the database stores only a hash of the token. The cookie is `__Host-` prefixed,
  `HttpOnly`, `Secure` and `SameSite=Lax`.
- A sign-in lasts 12 hours, or 2 hours without use. "Keep me signed in" (if the
  studio allows it in Settings → Security) lasts 30 days, or 7 days without use,
  on that one device.
- Signing out ends the session on the server, so a copied cookie stops working.
  Changing a password, turning access off, resetting someone's two-step or
  "Sign out everywhere" ends sessions straight away.
- Your account lists every device you're signed in on, with a sign-out button
  for each, and your recent sign-ins. Team shows everyone's sign-in history.

## Protections in every page and request

- **Content Security Policy** with a fresh nonce on every page and
  `'strict-dynamic'`: only the app's own scripts run, so injected script can't.
  No plugins (`object-src 'none'`), no changing the base URL, forms post only to
  the app.
- **No framing.** Pages can't be embedded by other sites (clickjacking), except
  the public order form, which any HTTPS site can embed so it can sit on the
  studio's website.
- **Cross-site requests are refused.** Every change through the API must come
  from the app itself (checked with the browser's `Origin` and `Sec-Fetch-Site`
  headers), on top of the `SameSite` cookie.
- **Headers:** HSTS for two years (HTTPS only), `nosniff`, a strict referrer
  policy, camera allowed only for the app itself, no microphone or location,
  `Cross-Origin-Opener-Policy: same-origin`.
- **Public links** (invoices, delivery photos, courier runs, calendar feeds,
  unsubscribe links) use long random or signed tokens, aren't indexed by search
  engines and don't leak their address to other sites. Photo files are served
  with a sandboxing policy. A courier's run link shows addresses, names, phone
  numbers and delivery notes, never prices or card messages, and stops working two
  days after the run; a new link can be made at any time, which ends the old one.
  A calendar link can be turned off or replaced from Your account.
- **Store orders** arrive only with a valid Shopify signature, and each Shopify
  order is taken once however often Shopify sends it.
- **Rate limits:** the public order form takes 5 requests per 10 minutes and 25 a
  day from one network; business-card reading is limited to 40 an hour per person;
  a courier's run link takes 120 requests per 10 minutes from one network and 400
  an hour in all.
- **The daily job** (`/api/cron/daily`) needs `CRON_SECRET` when it's set. Without
  it, it answers only Vercel's scheduler, at most 3 times an hour.
- **Roles and permissions** limit what each person sees and can do, and are
  checked on the server, not only hidden in the interface.
- **Audit log:** every change, export, download and sign-in event is recorded.
- **Dependencies:** `npm audit` reported no known vulnerabilities when this was
  written (Next.js 15.5.29). Run it before each release.

## Privacy (PIPEDA and CASL)

| Obligation | Where it lives |
| --- | --- |
| Name someone accountable for privacy | Settings → Privacy |
| Tell people what you collect, why, who sees it, where it's kept and for how long | The public notice at `/privacy`, linked from the sign-in page and the order form |
| Say when information is stored outside Canada | Settings → Privacy → "Where the information is kept" (Vercel runs in the US; check Neon's region in its console) |
| Give a customer their information (within 30 days) | Customer → ⋯ → Download their information (a zip of spreadsheets) |
| Correct it | Edit the customer |
| Delete it on request | Customer → ⋯ → Erase personal details. Name, phone, email, addresses, notes, conversation notes and order photos are removed for good; orders, invoices and payments stay with amounts and dates but no name, because the Canada Revenue Agency requires business records for six years |
| Marketing consent and unsubscribes (CASL) | Consent type and date on customers and contacts; act on an unsubscribe within 10 business days |
| Record every breach, keep the records 24 months, report serious ones | Settings → Privacy → Record an incident. Records can't be deleted from the app. If there's a real risk of significant harm, report to the Office of the Privacy Commissioner and tell the people affected as soon as possible |
| Keep only what's needed | Sign-in records are deleted after 24 months, ended sessions after 90 days, rate-limit counters after 2 days and Stripe notifications after 90 days, automatically. Trash is not emptied automatically, because it can hold tax records |
| Online signatures | What a signature records is listed in the privacy notice. A customer's download includes `signatures.csv`; erasing them blanks the signer's name, IP address and browser |

Reporting a breach to the Privacy Commissioner:
https://www.priv.gc.ca/en/report-a-concern/report-a-privacy-breach-at-your-organization/report-a-privacy-breach-at-your-business/
and its tool for judging "real risk of significant harm":
https://www.priv.gc.ca/en/privacy-topics/business-privacy/breaches-and-safeguards/privacy-breaches-at-your-business/rrosh-tool/

Canada's federal privacy law is being rewritten (a new bill was tabled in
June 2026). Review this section when it passes.

## Environment variables

| Variable | What it's for |
| --- | --- |
| `SESSION_SECRET` | Required in production. At least 32 random characters. Signs session cookies and sign-in steps, and encrypts two-step keys |
| `DATABASE_URL` | Neon connection string |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Only used to create the first admin on an empty database. That password must be changed at first sign-in |
| `CRON_SECRET` | Recommended. Locks the daily job to Vercel's scheduler |
| `ANTHROPIC_API_KEY` | Optional. Reads business cards from a photo |
| `RESET_2FA_FOR` | Emergency only, see "Locked out" below. Remove it straight after use |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Card payments. Test keys on Preview, live keys on Production only. See PAYMENTS.md |
| `SHOPIFY_WEBHOOK_SECRET` | Optional. The signing key Shopify shows under Notifications → Webhooks. A store order is taken only when its signature matches |
| `RESEND_API_KEY` | Optional. Sends emails to clients once Settings → Emails is on. A key that can only send is enough |
| `APP_URL` | Optional. The address used in links that leave the app (emails, card pages), if it isn't the Vercel one |

Settings → System checks these and warns about anything missing or risky.

**Changing `SESSION_SECRET`** signs everyone out and makes the stored two-step
keys unreadable. Before you change it, make sure you have recovery codes. After
the change: sign in with a recovery code, then reset two-step for everyone else
from Team (they set it up again at their next sign-in) and move your own to your
phone again under Your account.

## Locked out

- **Someone lost their phone and has recovery codes:** they sign in with a
  recovery code, then use Your account → Move to a new phone.
- **Someone lost their phone and their recovery codes:** an admin opens Team →
  ⋯ → Reset two-step sign-in. That person signs in with their password and, if
  it's required for them, sets it up again.
- **The only admin lost both:**
  1. In Vercel → Settings → Environment Variables, add `RESET_2FA_FOR` with your
     email address, then redeploy.
  2. Sign in with your email and password. Two-step is cleared for your account
     only, and you're asked to set it up again straight away. This is recorded
     in the audit log.
  3. Delete `RESET_2FA_FOR` and redeploy. While it's set, anyone with your
     password can skip the code, and Settings → System shows a warning.
- **Someone forgot their password:** an admin sets a temporary one from Team →
  ⋯ → Set a temporary password.
- **The only admin forgot their password:** run
  `node scripts/temp-password-sql.mjs you@example.com` on any computer with this
  project, paste the SQL it prints into Neon → SQL Editor, and sign in with the
  temporary password it shows. The app asks for a new password straight away, and
  two-step sign-in still applies. (`ADMIN_PASSWORD` only matters on an empty
  database.) A second admin you trust avoids needing any of this.

## Testing

```
npm test                 # unit tests, including RFC 4226/6238 test vectors
npm run test:e2e         # against a running local server: sign-in, two-step,
                         # sessions, cross-site requests, headers, privacy tools
node scripts/e2e-payments.mjs   # signing and card payments, against scripts/stripe-mock.mjs
```

The end-to-end scripts refuse to run against production. They need
`ADMIN_EMAIL`, `ADMIN_PASSWORD` and, once two-step is on, `ADMIN_TOTP` (the
owner's authenticator key on the local database).

## Not covered yet

- Passkeys (sign-in with Face ID or a fingerprint). The two-step code is the
  strongest option today; passkeys would be the next step.
- An automated alert when sign-ins fail in bulk. Team shows the failed count for
  the week.
- Field-level encryption of customer records. The database is encrypted at rest
  by Neon, and access to it is limited to the app.
