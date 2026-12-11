import { test } from "node:test";
import assert from "node:assert/strict";
import { postalArea, townOf, windowOf, sortStops, groupByArea, mapsRouteUrl, mapsSearchUrl, telHref, reasonLabel } from "../lib/runs-shared.js";

test("the postal area and town come out of an address as people type it", () => {
  assert.equal(postalArea("1 Square One Dr, Mississauga, ON L5B 2C9"), "L5B");
  assert.equal(postalArea("3045 southcreek rd mississauga l4x2x6"), "L4X");
  assert.equal(postalArea("12 King St W, Toronto"), "");
  assert.equal(postalArea("Unit 4, D5B 2C9"), "", "no Canadian postal code starts with D");
  assert.equal(townOf("1 Square One Dr, Mississauga, ON L5B 2C9"), "Mississauga");
  assert.equal(townOf("88 Queen St E, Brampton, Ontario"), "Brampton");
  assert.equal(townOf("88 Queen St E"), "");
});

test("a stop's time: a set time first, then the store's window, then none", () => {
  assert.deepEqual(windowOf({ delivery_time: "09:30" }), { label: "9:30 a.m.", rank: 570 });
  assert.equal(windowOf({ delivery_time: "14:05" }).label, "2:05 p.m.");
  assert.equal(windowOf({ notes: "Note at checkout: gate code 44\nDelivery window: Sun 14 Feb, morning" }).label, "Morning");
  assert.equal(windowOf({ notes: "Delivery window: evening" }).label, "Evening");
  assert.equal(windowOf({}).label, "");
  assert.ok(windowOf({ delivery_time: "09:30" }).rank < windowOf({ notes: "Delivery window: afternoon" }).rank);
  assert.ok(windowOf({ notes: "Delivery window: evening" }).rank < windowOf({}).rank, "no time goes last");
});

test("stops start in time order, then by area, then by street", () => {
  const list = [
    { id: 1, address: "9 B St, Mississauga, ON L5N 1A1" },
    { id: 2, address: "1 A St, Mississauga, ON L4X 1A1", notes: "Delivery window: evening" },
    { id: 3, address: "5 C St, Mississauga, ON L5B 1A1", delivery_time: "10:00" },
    { id: 4, address: "2 A St, Mississauga, ON L4X 1A1" },
  ];
  assert.deepEqual(sortStops(list).map((o) => o.id), [3, 2, 4, 1]);
  const groups = groupByArea(list);
  assert.deepEqual(groups.map((g) => g.area), ["L4X", "L5B", "L5N"]);
  assert.equal(groups[0].orders.length, 2);
});

test("Google Maps links: one place, or directions through up to ten stops in order", () => {
  assert.equal(mapsSearchUrl("1 Square One Dr, Mississauga"), "https://www.google.com/maps/search/?api=1&query=1%20Square%20One%20Dr%2C%20Mississauga");
  const url = new URL(mapsRouteUrl(["A St", "B St", "C St"], "Studio Rd"));
  assert.equal(url.searchParams.get("destination"), "C St");
  assert.equal(url.searchParams.get("waypoints"), "A St|B St");
  assert.equal(url.searchParams.get("origin"), "Studio Rd");
  const long = new URL(mapsRouteUrl(Array.from({ length: 14 }, (_, i) => `${i + 1} Main St`)));
  assert.equal(long.searchParams.get("destination"), "10 Main St");
  assert.equal(long.searchParams.get("waypoints").split("|").length, 9);
  assert.equal(long.searchParams.get("origin"), null, "no start: from where the phone is");
  assert.equal(mapsRouteUrl([]), "");
});

test("phone links and reasons", () => {
  assert.equal(telHref("(647) 555-0123"), "tel:6475550123");
  assert.equal(telHref("n/a"), "");
  assert.equal(reasonLabel("no_answer"), "No one home");
  assert.equal(reasonLabel("weird"), "Couldn't deliver");
});
