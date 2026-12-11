import { test } from "node:test";
import assert from "node:assert/strict";
import {
  splitTitle, findRecipe, recipeForTitle, expand, recipeCost, marginOf, spreadShipment, demand, buyList, parseSheet, cleanLines,
} from "../lib/costing-shared.js";

const R = (product, variant, lines) => ({ product, variant, lines: cleanLines(lines) });
const recipes = [
  R("Rose Bouquet", "", [{ kind: "stem", item: "Rose, red", qty: 12 }, { kind: "good", item: "Wrap", qty: 1, unit_cost: 1.5 }]),
  R("Rose Bouquet", "Dozen", [{ kind: "stem", item: "Rose, red", qty: 12 }, { kind: "stem", item: "Baby's breath", qty: 3 }, { kind: "good", item: "Wrap", qty: 1, unit_cost: 1.5 }]),
  R("Rose Bouquet", "Dozen / Pink", [{ kind: "stem", item: "Rose, pink", qty: 12 }]),
  R("Forever Rose", "", [{ kind: "good", item: "Preserved rose", qty: 1, unit_cost: 18 }, { kind: "good", item: "Glass dome", qty: 1, unit_cost: 6 }]),
  R("Love & Mom", "", [{ kind: "product", item: "Rose Bouquet — Dozen", qty: 1 }, { kind: "product", item: "Forever Rose", qty: 1 }]),
  R("Loop", "", [{ kind: "product", item: "Loop", qty: 1 }]),
];

test("titles split into product and variant the way the store and quotes write them", () => {
  assert.deepEqual(splitTitle("Rose Bouquet — Dozen / Red"), { product: "Rose Bouquet", variant: "Dozen / Red" });
  assert.deepEqual(splitTitle("Rose Bouquet - Dozen"), { product: "Rose Bouquet", variant: "Dozen" });
  assert.deepEqual(splitTitle("Rose Bouquet (Dozen)"), { product: "Rose Bouquet", variant: "Dozen" });
  assert.deepEqual(splitTitle("Love & Mom"), { product: "Love & Mom", variant: "" });
});

test("the closest recipe wins: same variant, then the longest variant it starts with, then any variant", () => {
  assert.equal(findRecipe(recipes, "Rose Bouquet", "Dozen / Pink").variant, "Dozen / Pink");
  assert.equal(findRecipe(recipes, "rose bouquet", "Dozen / Red").variant, "Dozen");
  assert.equal(findRecipe(recipes, "Rose Bouquet", "Half dozen").variant, "");
  assert.equal(findRecipe(recipes, "Peony Vase", ""), null);
  assert.equal(recipeForTitle(recipes, "Rose Bouquet — Dozen / Red").variant, "Dozen");
  assert.equal(recipeForTitle(recipes, "Forever Rose").product, "Forever Rose");
});

test("a bundle opens up into its pieces' stems and goods; loops stop", () => {
  const e = expand(recipeForTitle(recipes, "Love & Mom"), recipes, 2);
  assert.deepEqual([...e.stems.values()].map((s) => [s.name, s.qty]), [["Rose, red", 24], ["Baby's breath", 6]]);
  assert.deepEqual(e.goods.map((g) => [g.name, g.qty]), [["Wrap", 2], ["Preserved rose", 2], ["Glass dome", 2]]);
  const loop = expand(recipeForTitle(recipes, "Loop"), recipes);
  assert.ok(loop.missing.some((m) => /loops/.test(m)));
});

test("cost to make uses landed stem costs, and says what it couldn't price", () => {
  const cost = { "rose, red": 1.4, "baby's breath": 0.5 };
  const c = recipeCost(recipeForTitle(recipes, "Love & Mom"), recipes, (name) => cost[name.toLowerCase()] ?? null);
  // 12 × 1.40 + 3 × 0.50 + 1.50 wrap + 18 + 6
  assert.equal(c.cost, 43.8);
  assert.deepEqual(c.unknown, []);
  const pink = recipeCost(findRecipe(recipes, "Rose Bouquet", "Dozen / Pink"), recipes, () => null);
  assert.deepEqual(pink.unknown, ["Rose, pink"]);
  assert.equal(marginOf(120, 43.8), 64);
  assert.equal(marginOf(0, 10), null);
});

test("a shipment's fees spread over its batches by stems or by value", () => {
  const batches = [{ id: 1, stems: 500, farm: 0.8 }, { id: 2, stems: 250, farm: 2.0 }];
  const fees = { freight: 120, customs: 30, broker: 0, other: 0 };
  const byStems = spreadShipment(batches, fees, "stems");
  assert.deepEqual(byStems.map((b) => b.landed), [1, 2.2], "150 over 750 stems is 20¢ a stem");
  const byValue = spreadShipment(batches, fees, "value");
  // value 400 + 500 = 900; batch 1 gets 400/900 of 150 = 66.67 over 500 stems
  assert.deepEqual(byValue.map((b) => b.landed), [0.9333, 2.3333]);
  assert.deepEqual(spreadShipment(batches, {}, "stems").map((b) => b.landed), [0.8, 2]);
});

test("booked orders turn into stems to buy: lines × recipes, minus the cooler, in whole bunches", () => {
  const orders = [
    { lines: [{ title: "Rose Bouquet", variant: "Dozen / Red", qty: 3 }, { title: "Forever Rose", qty: 1 }] },
    { lines: [{ title: "Love & Mom", qty: 1 }, { title: "Peony Vase", qty: 2 }, { title: "Bloom Bar", qty: 1, rental_id: 4 }] },
    { items_desc: "Something typed by hand" },
  ];
  const d = demand(orders, recipes);
  assert.equal(d.need.get("rose, red").qty, 48);
  assert.equal(d.need.get("baby's breath").qty, 12);
  assert.deepEqual([...d.noRecipe.entries()], [["Peony Vase", 2]]);
  assert.equal(d.typed, 1);
  const list = buyList(d.need, new Map([["rose, red", 10]]), new Map([["rose, red", 25], ["baby's breath", 10]]), new Map([["rose, red", 1.4]]));
  const rose = list.find((x) => x.key === "rose, red");
  assert.deepEqual([rose.need, rose.have, rose.short, rose.bunches, rose.buy, rose.cost], [48, 10, 38, 2, 50, 70]);
  const bb = list.find((x) => x.key === "baby's breath");
  assert.deepEqual([bb.short, bb.bunches, bb.buy, bb.cost], [12, 2, 20, null]);
});

test("the fill-in sheet pastes in tab by tab, found by its header rows", () => {
  const text = [
    "Product\tVariant\tKind\tItem\tQty\tUnit cost\tNotes",
    "Rose Bouquet\tDozen\tstem\tRose, red\t12\t\t",
    "Rose Bouquet\tDozen\tgood\tWrap\t1\t1.50\t",
    "Rose Bouquet\tDozen\tstem\tBaby's breath\t3\t\tconfirm",
    "\t\t\t\t\t\t",
    "Wedding Box\tL\tstem\tRose, white\t\t\tto fill in",
    "Variety\tStems per bunch\tSupplier\tNotes",
    "Rose, red\t25\tFarm Direct\tconfirm",
    "Peony\t10\t\t",
    "Item\tHow many you own\tDays blocked before\tDays blocked after\tRental price\tNotes",
    "Bloom Bar\t1\t1\t1\t650\t",
    "Limit\tCounts\tWords to match\tPeriod\tMax\tNotes",
    "Wedding boxes\titems\tWedding Box\tday\t10\t",
    "Full-service weddings\tevents\t\tmonth\t4\t",
  ].join("\n");
  const p = parseSheet(text);
  assert.equal(p.recipes.length, 1, "a recipe row with no quantity isn't a line");
  assert.deepEqual(p.recipes[0].lines.map((l) => [l.kind, l.item, l.qty, l.unit_cost]), [["stem", "Rose, red", 12, null], ["good", "Wrap", 1, 1.5], ["stem", "Baby's breath", 3, null]]);
  assert.deepEqual(p.stems, [{ name: "Rose, red", bunch_size: 25, supplier: "Farm Direct", notes: "confirm" }, { name: "Peony", bunch_size: 10, supplier: "", notes: "" }]);
  assert.deepEqual(p.rentals, [{ name: "Bloom Bar", quantity: 1, days_before: 1, days_after: 1, price: 650, notes: "" }]);
  assert.deepEqual(p.limits.map((l) => [l.label, l.counts, l.words, l.period, l.max]), [["Wedding boxes", "items", "Wedding Box", "day", 10], ["Full-service weddings", "events", "Full-service weddings", "month", 4]]);
  const csv = parseSheet('Variety,Stems per bunch,Supplier,Notes\n"Rose, red",25,"Farm ""Direct""",');
  assert.deepEqual(csv.stems[0], { name: "Rose, red", bunch_size: 25, supplier: 'Farm "Direct"', notes: "" });
  assert.equal(parseSheet("just some words\nmore words").ignored, 2);
});

test("a batch with no farm price takes its share of the fees but keeps an unknown cost", () => {
  const out = spreadShipment([{ id: 1, stems: 10, farm: 1 }, { id: 2, stems: 10, farm: null }], { freight: 20 }, "stems");
  assert.deepEqual(out.map((b) => [b.id, b.farm, b.landed, b.share]), [[1, 1, 2, 1], [2, null, null, 1]]);
});
