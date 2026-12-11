import { db, getBusiness } from "@/lib/db";
import { getPrivacy } from "@/lib/privacy";
import { getSecurity } from "@/lib/security/policy.js";
import { getPayments } from "@/lib/payments/config.js";
import { getEmails } from "@/lib/email/outbox.js";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const business = await getBusiness();
  return { title: `${business.name} — Privacy`, robots: { index: true, follow: true } };
}

function longDate(iso) {
  if (!iso) return "";
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-CA", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/* The public privacy notice, filled in from Settings → Business and Settings → Privacy. */
export default async function PrivacyPage() {
  const sql = await db();
  const [business, privacy, security, payments, emails] = await Promise.all([getBusiness(sql), getPrivacy(sql), getSecurity(sql), getPayments(sql), getEmails(sql)]);
  // say only what's true of how this studio has sign-in set up
  const signIn = {
    everyone: "Staff sign in with their own account, a strong password and a code from their phone",
    managers: "Staff sign in with their own account and a strong password, and managers and admins also need a code from their phone",
    admins: "Staff sign in with their own account and a strong password, and admins also need a code from their phone",
    none: "Staff sign in with their own account and a strong password",
  }[security.require2fa];
  const name = business.name || "We";
  const words = String(business.name || "").split(" ");
  const contactEmail = privacy.contactEmail || business.email || "";
  const contactName = privacy.contactName || "our privacy contact";

  return (
    <div className="public-wrap privacy-doc">
      <div className="public-hero">
        <div className="wm-name">{words[0]}</div>
        {words.length > 1 && <div className="wm-sub">{words.slice(1).join(" ")}</div>}
        <h1>How we handle your information</h1>
        <p>What we collect when you order from us, why, and what you can ask us to do with it.</p>
      </div>

      <article className="card privacy-card">
        <section>
          <h2>Who's responsible</h2>
          <p>
            {name}{business.address ? `, ${business.address},` : ""} is responsible for the personal information described here.
            {" "}For questions or requests, contact {contactName}
            {contactEmail ? <> at <a href={`mailto:${contactEmail}`}>{contactEmail}</a></> : null}
            {business.phone ? <> or call {business.phone}</> : null}.
          </p>
        </section>

        <section>
          <h2>What we collect</h2>
          <ul>
            <li><strong>When you order or ask for a quote:</strong> your name, phone, email, the delivery or event address and date, what you'd like, any notes or card message, and how you'd like us to reach you. When you send flowers to someone, their name, address and phone, so we can deliver them.</li>
            <li><strong>When you order on our online store:</strong> the store (Shopify) passes us the same order details, including the card message and who it's for. Shopify handles the card payment; we see only the amount and status.</li>
            {payments.signing && (
              <li><strong>When you sign a quote online:</strong> the name you type, the date and time, your internet (IP) address and browser, and a fingerprint of the exact quote and terms you accepted, so we can show what was agreed.</li>
            )}
            <li><strong>When you pay:</strong> the amount, date, payment method and reference. {payments.cards
              ? "Card payments are processed by Stripe, which receives your card details directly; we never see or store card numbers."
              : "Card details are handled by the payment provider; we don't store card numbers."}</li>
            <li><strong>Photos:</strong> pictures of your arrangement and, for deliveries, of where it was left, so we can show it arrived.</li>
            {emails.enabled && (
              <li><strong>Emails we send you:</strong> your quote, booking confirmation, receipts, balance reminders and delivery notes go out through Resend, an email service, which receives your email address and the message. We keep a note of what was sent and when, not the message itself. A review request comes at most once in six months, with a link to stop them.</li>
            )}
            <li><strong>For businesses we work with:</strong> contact details of the people we deal with and notes about our conversations.</li>
          </ul>
        </section>

        <section>
          <h2>Why we use it</h2>
          <p>
            To prepare, deliver and invoice your order, to contact you about it, and to keep the business and tax records the law
            requires. We send offers and seasonal news only if you said yes, or for a limited time after you buy from us where the
            law allows it. Every email has an unsubscribe link, and we act on it within 10 business days.
          </p>
        </section>

        <section>
          <h2>Who sees it</h2>
          <p>
            Only our staff who need it for their work; what each person can see depends on their role. Service providers that
            host and run our systems process it for us under contract. We don't sell your information, and we share it with
            others only when the law requires it.
          </p>
        </section>

        <section>
          <h2>Where it's kept</h2>
          <p>{privacy.storage}</p>
        </section>

        <section>
          <h2>How long we keep it</h2>
          <p>
            Orders, invoices and payment records are kept for six years after the end of the tax year they belong to, as the
            Canada Revenue Agency requires. Other details are kept while they help us serve you; ask and we'll delete what we
            don't have to keep.
          </p>
        </section>

        <section>
          <h2>How we protect it</h2>
          <p>
            Everything travels over encrypted connections. {signIn}; accounts lock after repeated wrong passwords; each role
            sees only what it needs; and every change is recorded. If something ever goes wrong in a way that puts you at real risk, we'll tell you and the Privacy
            Commissioner of Canada.
          </p>
        </section>

        <section>
          <h2>What you can ask us</h2>
          <ul>
            <li>For a copy of the information we hold about you. We'll answer within 30 days.</li>
            <li>To correct anything that's wrong.</li>
            <li>To stop marketing messages, at any time.</li>
            <li>To delete your details. We'll remove everything except the sales records tax law says we must keep, and those will no longer show your name.</li>
          </ul>
          <p>
            Write to {contactEmail ? <a href={`mailto:${contactEmail}`}>{contactEmail}</a> : "us"}. If you're not satisfied with
            our answer, you can complain to the{" "}
            <a href="https://www.priv.gc.ca" target="_blank" rel="noreferrer">Office of the Privacy Commissioner of Canada</a>.
          </p>
        </section>

        {privacy.updatedOn && <p className="privacy-updated">Last updated {longDate(privacy.updatedOn)}.</p>}
      </article>
    </div>
  );
}
