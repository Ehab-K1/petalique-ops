import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  verifyShopifyHmac, signShopifyBody, dateFromText, windowFromText, applyDateRule, parseShopifyOrder, sampleShopifyOrder, zonedDay,
} from "../lib/shopify/parse.js";

const SECRET = "shpss_" + "b".repeat(32);

test("a notification signed with the store's key passes; anything else fails", () => {
  const body = JSON.stringify({ id: 1, line_items: [] });
  const good = crypto.createHmac("sha256", SECRET).update(body).digest("base64");
  assert.equal(signShopifyBody(body, SECRET), good);
  assert.equal(verifyShopifyHmac(Buffer.from(body), good, SECRET), true);
  assert.equal(verifyShopifyHmac(body, good, SECRET), true);
  assert.equal(verifyShopifyHmac(body + " ", good, SECRET), false, "a changed body");
  assert.equal(verifyShopifyHmac(body, good, "another-key-entirely-123456"), false, "another key");
  assert.equal(verifyShopifyHmac(body, "", SECRET), false, "no signature");
  assert.equal(verifyShopifyHmac(body, good, ""), false, "no key set");
});

test("Valentine's size options read as dates in the right year", () => {
  // ordered in December: February is next year, and the weekday confirms it
  assert.equal(dateFromText("Dozen / Sat 13 Feb", "2026-12-10"), "2027-02-13");
  assert.equal(dateFromText("Sun 14 Feb, morning", "2026-12-10"), "2027-02-14");
  assert.equal(dateFromText("Fri 12 Feb, at work", "2026-12-10"), "2027-02-12");
  // ordered on the 12th for the 13th: same year
  assert.equal(dateFromText("Sat 13 Feb", "2027-02-12"), "2027-02-13");
  // written other ways
  assert.equal(dateFromText("2027-06-12", "2026-12-10"), "2027-06-12");
  assert.equal(dateFromText("June 12, 2027", "2026-12-10"), "2027-06-12");
  assert.equal(dateFromText("12 June", "2026-12-10"), "2027-06-12");
  // not dates
  assert.equal(dateFromText("Box M · about 225 stems", "2026-12-10"), "");
  assert.equal(dateFromText("Two Dozen / Red", "2026-12-10"), "");
  assert.equal(dateFromText("31 Feb", "2026-12-10"), "");
});

test("the delivery window is what follows the date", () => {
  assert.equal(windowFromText("Sun 14 Feb, morning"), "morning");
  assert.equal(windowFromText("Dozen / Fri 12 Feb, at work"), "at work");
  assert.equal(windowFromText("Dozen / Sat 13 Feb"), "");
});

test("date rules move a wedding date to the day the work goes out", () => {
  assert.equal(applyDateRule("2027-06-12", "same"), "2027-06-12"); // a Saturday
  assert.equal(applyDateRule("2027-06-12", "thursday_before"), "2027-06-10");
  assert.equal(applyDateRule("2027-06-13", "thursday_before"), "2027-06-10"); // Sunday
  assert.equal(applyDateRule("2027-06-11", "thursday_before"), "2027-06-10"); // Friday
  assert.equal(applyDateRule("2027-06-10", "thursday_before"), "2027-06-09"); // a Thursday wedding: the day before, not a week early
  assert.equal(applyDateRule("2027-06-12", "friday_before"), "2027-06-11");
  assert.equal(applyDateRule("2027-06-12", "day_before"), "2027-06-11");
  assert.equal(applyDateRule("2027-06-12", "two_days_before"), "2027-06-10");
  assert.equal(applyDateRule("", "day_before"), "");
});

const base = {
  id: 5550001, name: "#1001", created_at: "2026-12-10T15:00:00-05:00", processed_at: "2026-12-10T15:00:00-05:00",
  email: "Buyer@Example.com", financial_status: "paid", total_price: "166.11", current_total_price: "166.11",
  total_tax: "19.11", current_total_tax: "19.11", total_outstanding: "0.00",
  customer: { first_name: "Sam", last_name: "Buyer", phone: "416-555-0101" },
  shipping_address: { first_name: "Amira", last_name: "K", address1: "100 City Centre Dr", city: "Mississauga", province_code: "ON", zip: "L5B 2C9", phone: "416-555-0100" },
  shipping_lines: [{ title: "Local delivery", code: "Local Delivery" }],
  line_items: [
    { title: "Valentine's Roses", variant_title: "Dozen / Sun 14 Feb, morning", quantity: 1, price: "79.00", properties: [{ name: "Card message", value: "Be mine" }, { name: "_hidden", value: "x" }] },
    { title: "The Vase", variant_title: "Default Title", quantity: 1, price: "15.00", properties: [] },
  ],
  refunds: [],
};

test("a Valentine's store order becomes a delivery with the recipient, day, window and card", () => {
  const p = parseShopifyOrder(base);
  assert.equal(p.ref, "5550001");
  assert.equal(p.name, "#1001");
  assert.equal(p.fulfillment, "delivery");
  assert.equal(p.date, "2027-02-14");
  assert.equal(p.window, "morning");
  assert.equal(p.cardMessage, "Be mine");
  assert.equal(p.recipient.name, "Amira K");
  assert.equal(p.recipient.phone, "416-555-0100");
  assert.equal(p.buyer.name, "Sam Buyer");
  assert.equal(p.buyer.email, "buyer@example.com");
  assert.equal(p.address, "100 City Centre Dr, Mississauga, ON, L5B 2C9");
  assert.equal(p.itemsDesc, "1× Valentine's Roses (Dozen / Sun 14 Feb, morning), 1× The Vase");
  assert.deepEqual(p.lines.map((l) => [l.title, l.variant, l.qty]), [["Valentine's Roses", "Dozen / Sun 14 Feb, morning", 1], ["The Vase", "", 1]]);
  assert.equal(p.total, 166.11);
  assert.equal(p.tax, 19.11);
  assert.equal(p.net, 147);
  assert.equal(p.paid, 166.11);
  assert.equal(p.occasion, "Valentine's Day");
  assert.deepEqual(p.checks, []);
  assert.match(p.notes, /Delivery window: morning/);
});

test("a wedding box's date field goes out the Thursday before; the wedding date is kept", () => {
  const p = parseShopifyOrder({
    ...base, shipping_address: null, shipping_lines: [{ title: "Pickup at studio", code: "Pickup" }],
    line_items: [{ title: "The Thursday-Checked Wedding Box", variant_title: "Box M · about 225 stems", quantity: 1, price: "525.00",
      properties: [{ name: "Wedding date", value: "2027-06-12" }] }],
  });
  assert.equal(p.fulfillment, "pickup");
  assert.equal(p.date, "2027-06-10");
  assert.equal(p.eventDate, "2027-06-12");
  assert.equal(p.occasion, "Wedding");
  assert.match(p.notes, /Wedding date: 2027-06-12/);
  // the studio can say the box goes out on the day itself
  assert.equal(parseShopifyOrder({ ...base, line_items: [{ title: "Box", quantity: 1, price: "1", properties: [{ name: "Wedding date", value: "2027-06-12" }] }] },
    { dateRules: { "Wedding date": "same" } }).date, "2027-06-12");
});

test("an order without a date, or with two dates, is flagged for a person to check", () => {
  const none = parseShopifyOrder({ ...base, line_items: [{ title: "The Vase", quantity: 1, price: "15.00" }] });
  assert.equal(none.dateFound, false);
  assert.equal(none.date, "2026-12-10");
  assert.match(none.checks[0], /No date/);
  const two = parseShopifyOrder({ ...base, line_items: [
    { title: "Rose Bouquet", variant_title: "Dozen / Red", quantity: 1, price: "55", properties: [{ name: "Pickup or delivery date", value: "2027-01-05" }] },
    { title: "Rose Bouquet", variant_title: "Dozen / Pink", quantity: 1, price: "55", properties: [{ name: "Pickup or delivery date", value: "2027-01-09" }] },
  ] });
  assert.equal(two.date, "2027-01-05");
  assert.match(two.checks[0], /More than one date/);
});

test("payments and refunds come from the store's own figures", () => {
  const pending = parseShopifyOrder({ ...base, financial_status: "pending" });
  assert.equal(pending.paid, 0);
  const part = parseShopifyOrder({ ...base, financial_status: "partially_paid", total_outstanding: "66.11" });
  assert.equal(part.paid, 100);
  const refunded = parseShopifyOrder({
    ...base, financial_status: "partially_refunded", current_total_price: "151.11", current_total_tax: "17.38",
    refunds: [{ id: 77, created_at: "2026-12-11T10:00:00-05:00", transactions: [
      { kind: "refund", status: "success", amount: "15.00" }, { kind: "refund", status: "failure", amount: "99.00" },
    ] }],
  });
  assert.equal(refunded.paid, 166.11, "the original payment stays; the refund is its own line");
  assert.deepEqual(refunded.refunds.map((r) => [r.id, r.amount]), [["77", 15]]);
  assert.equal(refunded.total, 151.11);
  assert.equal(refunded.tax, 17.38);
});

test("removed lines are left out, and in-person sales are picked up on the day", () => {
  const p = parseShopifyOrder({ ...base, line_items: [...base.line_items, { title: "Chocolate Bar", quantity: 1, current_quantity: 0, price: "12" }] });
  assert.equal(p.lines.length, 2);
  const pos = parseShopifyOrder({ ...base, source_name: "pos", shipping_address: null, line_items: [{ title: "Gajra Pair", quantity: 2, price: "15" }] });
  assert.equal(pos.pos, true);
  assert.equal(pos.fulfillment, "pickup");
  assert.equal(pos.date, zonedDay(base.processed_at));
  assert.deepEqual(pos.checks, []);
});

test("the sample order reads like a real Valentine's delivery", () => {
  const raw = sampleShopifyOrder({ now: new Date("2026-12-10T12:00:00Z") });
  const p = parseShopifyOrder(raw);
  assert.equal(p.test, true);
  assert.equal(p.date, "2027-02-13");
  assert.equal(p.cardMessage.length > 0, true);
  assert.equal(p.total, 166.11);
  assert.equal(p.net, 147);
});
