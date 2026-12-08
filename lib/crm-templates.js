/*
 * Email / DM drafts. Prepared, never auto-sent: the user copies or opens them
 * in their own mail app. Written in Petalique's voice for GTA buyers.
 */
export const EMAIL_TEMPLATES = [
  {
    key: "b2b_intro", pipeline: "b2b", label: "B2B — first introduction",
    subject: "Fresh weekly florals for {company}",
    body: `Hi {first_name},

I'm {my_name} from Petalique Flora, a floral studio here in Mississauga. We design weekly arrangements for venues, offices and restaurants across the GTA — fresh every week, delivered and swapped by us, at a fixed monthly price so there are no surprises.

I'd love to put together a sample arrangement for {company} so you can see the quality in person. Would a 10-minute call this week work to hear what you have now and what you'd like to change?

Warm regards,
{my_name}
Petalique Flora · {business_phone}`,
  },
  {
    key: "b2b_catalogue", pipeline: "b2b", label: "B2B — catalogue / portfolio",
    subject: "Our portfolio + standing-order pricing",
    body: `Hi {first_name},

Following up with our portfolio so you can see recent reception, lobby and table work. For standing orders we offer:

• Weekly or bi-weekly delivery and refresh
• Locked pricing for the length of the agreement
• Seasonal colour changes at no extra cost
• One invoice per month

Happy to tailor a quote for {company} — what quantity and how often would suit you?

{my_name}
Petalique Flora · {business_phone}`,
  },
  {
    key: "b2b_value", pipeline: "b2b", label: "B2B — value proposition",
    subject: "Making flowers one less thing to manage at {company}",
    body: `Hi {first_name},

Most of the teams we work with came to us because their flowers were inconsistent week to week or the supplier was hard to reach. With Petalique you get one point of contact, photos of every delivery, and replacements within 24 hours if anything isn't right.

If it helps, I can drop off a complimentary sample this week. Which day works?

{my_name} · {business_phone}`,
  },
  {
    key: "b2c_response", pipeline: "b2c", label: "B2C — inquiry response",
    subject: "Your {occasion} florals — Petalique Flora",
    body: `Hi {first_name},

Thank you for reaching out about your {occasion}! We'd love to help.

To put together an accurate quote, could you share:
1. Your colour palette (or a few inspiration photos)
2. Quantities for each piece
3. Delivery address or if you'd prefer pickup in Mississauga
4. Your budget range

We take a 50% deposit to hold your date of {date}. Talk soon!

{my_name}
Petalique Flora · {business_phone}`,
  },
  {
    key: "b2c_quote_follow", pipeline: "b2c", label: "B2C — quote follow-up",
    subject: "Following up on your quote",
    body: `Hi {first_name},

Just checking in on the quote I sent for your {occasion}. Happy to adjust flowers, colours or quantities to fit your budget.

Dates around {date} are filling up, so let me know if you'd like me to hold yours with the deposit.

{my_name} · {business_phone}`,
  },
  {
    key: "b2c_deposit", pipeline: "b2c", label: "B2C — deposit reminder",
    subject: "Holding your date — deposit details",
    body: `Hi {first_name},

We're excited to work on your {occasion}! To lock in {date}, the deposit can be sent by e-transfer to {business_email} with your name in the message.

Once received I'll confirm everything in writing.

{my_name} · {business_phone}`,
  },
  {
    key: "reengage", pipeline: "any", label: "Re-engagement",
    subject: "It's been a while — something new at Petalique",
    body: `Hi {first_name},

It's been a little while! We've just brought in this season's flowers and I thought of you. If you have anything coming up, I'd be glad to help — and as a returning client you'll have first pick of dates.

{my_name} · {business_phone}`,
  },
];

export function fillTemplate(text, vars) {
  return String(text || "").replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null && vars[k] !== "" ? vars[k] : `[${k.replace(/_/g, " ")}]`));
}
