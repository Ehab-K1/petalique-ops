import { db, getBusiness } from "@/lib/db";
import { readUnsubscribeToken } from "@/lib/email/outbox.js";

export const dynamic = "force-dynamic";
export const metadata = { title: "Email preferences", robots: { index: false, follow: false } };

/* Public: the page an email's "stop review requests and offers" link opens. */
export default async function UnsubscribePage({ params, searchParams }) {
  const { token } = await params;
  const sp = (await searchParams) || {};
  const sql = await db();
  const business = await getBusiness(sql);
  const parts = String(business.name || "").split(" ");
  const customerId = readUnsubscribeToken(token);
  let already = false;
  if (customerId) {
    const [c] = await sql`SELECT consent_type FROM customers WHERE id = ${customerId}`;
    already = c?.consent_type === "unsubscribed";
  }
  const done = sp.done === "1" || already;

  return (
    <div className="shared-wrap">
      <div className="doc-brand-center" style={{ marginBottom: 22 }}>
        <div className="name">{parts[0]}</div>
        {parts.length > 1 && <div className="tag">{parts.slice(1).join(" ")}</div>}
      </div>
      <div className="shared-card unsub-card">
        {!customerId ? (
          <>
            <h1 className="unsub-title">This link doesn't work</h1>
            <p>It may have been copied only in part. Reply to any email from us and we'll take you off the list by hand.</p>
          </>
        ) : done ? (
          <>
            <h1 className="unsub-title">You're off the list</h1>
            <p>
              No more review requests or offers from {business.name}. You'll still hear from us about orders you place: receipts,
              deliveries and anything you owe.
            </p>
            <p className="muted">Changed your mind? Reply to any of our emails{business.phone ? ` or call ${business.phone}` : ""}.</p>
          </>
        ) : (
          <>
            <h1 className="unsub-title">Stop review requests and offers?</h1>
            <p>
              You'll still hear from us about orders you place: receipts, deliveries and anything you owe. Nothing else.
            </p>
            <form method="post" action={`/api/public/unsubscribe/${token}`}>
              <input type="hidden" name="from" value="page" />
              <button className="btn" type="submit">Stop them</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
