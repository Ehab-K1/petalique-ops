import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rentalWindow, rentalLines, overlaps, bucketOf, bucketLabel, matches, orderLines, unitsFor, usage, crowded, cleanLimits,
} from "../lib/capacity-shared.js";
import { fingerprint } from "../lib/payments/math.js";

test("a rental is away from its set-up days before to its days after", () => {
  assert.deepEqual(rentalWindow("2027-06-12", { days_before: 1, days_after: 2 }), { start: "2027-06-11", end: "2027-06-14" });
  assert.deepEqual(rentalWindow("2027-06-12", { days_before: 0, days_after: 0 }), { start: "2027-06-12", end: "2027-06-12" });
  assert.equal(rentalWindow("", { days_before: 1 }), null);
  assert.equal(overlaps({ start: "2027-06-11", end: "2027-06-13" }, { start: "2027-06-13", end: "2027-06-15" }), true, "sharing a day is a clash");
  assert.equal(overlaps({ start: "2027-06-11", end: "2027-06-12" }, { start: "2027-06-13", end: "2027-06-15" }), false);
});

test("rental lines take their own day, or the first event day", () => {
  const lines = rentalLines([
    { name: "Bouquet", qty: 1, price: 90 },
    { name: "Flower wall", qty: 1, rental_id: 4, rental_date: "" },
    { name: "Gold arch", qty: 2, rental_id: "7", rental_date: "2027-06-13" },
    { name: "Bad", qty: 0, rental_id: 9 },
  ], "2027-06-12");
  assert.deepEqual(lines.map((l) => [l.key, l.rental_id, l.qty, l.date]), [["1", 4, 1, "2027-06-12"], ["2", 7, 2, "2027-06-13"]]);
});

test("days fall into their day, weekend (Fri–Sun), week (Mon–Sun) and month", () => {
  assert.deepEqual(bucketOf("2027-06-12", "day"), { key: "2027-06-12", start: "2027-06-12", end: "2027-06-12" });
  assert.deepEqual(bucketOf("2027-06-12", "weekend"), { key: "we:2027-06-11", start: "2027-06-11", end: "2027-06-13" }, "a Saturday");
  assert.deepEqual(bucketOf("2027-06-13", "weekend"), { key: "we:2027-06-11", start: "2027-06-11", end: "2027-06-13" }, "a Sunday");
  assert.equal(bucketOf("2027-06-09", "weekend"), null, "a Wednesday isn't in a weekend");
  assert.deepEqual(bucketOf("2027-06-13", "week"), { key: "wk:2027-06-07", start: "2027-06-07", end: "2027-06-13" }, "Sunday ends the week");
  assert.deepEqual(bucketOf("2028-02-10", "month"), { key: "mo:2028-02", start: "2028-02-01", end: "2028-02-29" });
  assert.equal(bucketLabel(bucketOf("2027-06-12", "day"), "day"), "Sat, Jun 12");
  assert.equal(bucketLabel(bucketOf("2027-06-12", "weekend"), "weekend"), "the weekend of Jun 11");
  assert.equal(bucketLabel(bucketOf("2027-06-12", "month"), "month"), "June 2027");
});

test("orders count by their lines, or by what was typed (“2× Wedding Box”)", () => {
  assert.equal(matches("Wedding Box (Large)", "wedding box, bridal box"), true);
  assert.equal(matches("Rose Bouquet", "wedding box"), false);
  assert.deepEqual(orderLines({ lines: [{ title: "Wedding Box", variant: "Large", qty: 3 }] }), [{ text: "Wedding Box Large", qty: 3 }]);
  assert.deepEqual(orderLines({ items_desc: "2× Wedding Box, 1× Bridal bouquet" }), [{ text: "Wedding Box", qty: 2 }, { text: "Bridal bouquet", qty: 1 }]);
  assert.deepEqual(orderLines({ items_desc: "Wedding Box for the head table", quantity: "4" }), [{ text: "Wedding Box for the head table", qty: 4 }]);
  const pieces = { counts: "items", words: "Wedding Box" };
  const events = { counts: "events", words: "full-service" };
  assert.equal(unitsFor({ items_desc: "2× Wedding Box, 1× Wedding Box mini" }, pieces), 3);
  assert.equal(unitsFor({ items_desc: "Garden roses", occasion: "Full-service wedding" }, events), 1);
  assert.equal(unitsFor({ items_desc: "Garden roses" }, events), 0);
});

test("usage adds up per period, and crowded lists what's at or near a limit", () => {
  const rules = cleanLimits([
    { id: "box", label: "Wedding boxes", counts: "items", words: "Wedding Box", period: "day", max: 4 },
    { id: "fs", label: "Full-service weddings", counts: "events", words: "full-service", period: "month", max: 2 },
  ]);
  const orders = [
    { delivery_date: "2027-06-12", items_desc: "3× Wedding Box" },
    { delivery_date: "2027-06-12", lines: [{ title: "Wedding Box", qty: 1 }] },
    { delivery_date: "2027-06-13", items_desc: "1× Wedding Box" },
    { delivery_date: "2027-06-05", items_desc: "Arch", occasion: "Full-service wedding" },
    { delivery_date: "2027-06-26", items_desc: "Aisle", occasion: "full-service" },
    { delivery_date: "2027-07-02", items_desc: "Aisle", occasion: "full-service" },
  ];
  const u = usage(rules, orders);
  assert.equal(u.get("box|2027-06-12").used, 4);
  assert.equal(u.get("box|2027-06-13").used, 1);
  assert.equal(u.get("fs|mo:2027-06").used, 2);
  assert.equal(u.get("fs|mo:2027-07").used, 1);
  const c = crowded(rules, orders);
  assert.deepEqual(c.map((x) => `${x.rule.id}:${x.bucket.key}:${x.used}`), ["fs:mo:2027-06:2", "box:2027-06-12:4"]);
});

test("limits are cleaned: no name, no words or no number means no limit", () => {
  const out = cleanLimits([
    { label: " Wedding  boxes ", words: "Wedding Box", max: "10", period: "fortnight", counts: "x" },
    { label: "", words: "x", max: 3 },
    { label: "Arches", words: "", max: 3 },
    { label: "Zero", words: "z", max: 0 },
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { id: "l1", label: "Wedding boxes", counts: "items", words: "Wedding Box", period: "day", max: 10 });
});

test("a rental's day is part of what's signed; quotes without rentals sign the same as before", () => {
  const base = { number: "Q-1", items: [{ name: "Bouquet", qty: 1, price: 100 }], tax_rate: 13 };
  const before = fingerprint(base);
  assert.equal(fingerprint({ ...base, items: [{ ...base.items[0], rental_date: "2027-06-12" }] }), before, "a stray date on a normal line changes nothing");
  const rented = { ...base, items: [...base.items, { name: "Flower wall", qty: 1, price: 400, rental_id: 3, rental_date: "2027-06-12" }] };
  const moved = { ...rented, items: [rented.items[0], { ...rented.items[1], rental_date: "2027-06-19" }] };
  assert.notEqual(fingerprint(rented), fingerprint(moved), "moving the rental's day asks for a new signature");
});
