import { test } from "node:test";
import assert from "node:assert/strict";
import { timeAgo, deviceLabel, initials, studioDay } from "../lib/when.js";
import { crc32, zip } from "../lib/zip.js";
import { permsFor, appCan, mergePerms } from "../lib/app-perms.js";
import { auditFilters, auditQuery, recordHref, actionTone, areaLabel, isFiltered } from "../lib/audit.js";

const NOW = Date.parse("2026-12-08T18:00:00Z");

test("timeAgo reads like a person would say it", () => {
  assert.equal(timeAgo("2026-12-08T17:59:40Z", NOW), "just now");
  assert.equal(timeAgo("2026-12-08T17:45:00Z", NOW), "15 min ago");
  assert.equal(timeAgo("2026-12-08T15:00:00Z", NOW), "3 h ago");
  assert.equal(timeAgo("2026-12-07T12:00:00Z", NOW), "yesterday");
  assert.equal(timeAgo("2026-12-04T12:00:00Z", NOW), "4 days ago");
  assert.equal(timeAgo("2026-11-02T12:00:00Z", NOW), "Nov 2");
  assert.equal(timeAgo("2025-03-02T12:00:00Z", NOW), "Mar 2, 2025");
  assert.equal(timeAgo(null, NOW), "");
});

test("studioDay uses Toronto's calendar, not UTC's", () => {
  // 02:00 UTC on the 9th is still the evening of the 8th in Toronto
  assert.equal(studioDay("2026-12-09T02:00:00Z"), "2026-12-08");
  assert.equal(studioDay("2026-07-01T03:30:00Z"), "2026-06-30");
});

test("deviceLabel names common browsers and devices", () => {
  assert.equal(deviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"), "Chrome on Mac");
  assert.equal(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"), "Safari on iPhone");
  assert.equal(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"), "Edge on Windows");
  assert.equal(deviceLabel("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"), "Chrome on Android");
  assert.equal(deviceLabel("curl/8.4.0"), "a script");
  assert.equal(deviceLabel(""), "");
});

test("initials", () => {
  assert.equal(initials("Maya Chen"), "MC");
  assert.equal(initials("Jo"), "J");
  assert.equal(initials("  Ana  María  López "), "AL");
  assert.equal(initials(""), "?");
});

test("crc32 matches the standard check value", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test("zip writes a well-formed archive with every file listed", () => {
  const files = [{ name: "READ ME.txt", data: "hello" }, { name: "customers.csv", data: "id,name\r\n1,Zoë" }];
  const buf = zip(files, new Date(2026, 11, 8, 10, 30, 0));
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50);
  assert.equal(buf.readUInt16LE(eocd + 10), 2);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  assert.equal(cdOffset + cdSize, eocd);
  // the second central entry points at the second local header, with the right name and size
  const first = cdOffset;
  const nameLen = buf.readUInt16LE(first + 28);
  const second = first + 46 + nameLen;
  assert.equal(buf.readUInt32LE(second), 0x02014b50);
  const local = buf.readUInt32LE(second + 42);
  assert.equal(buf.readUInt32LE(local), 0x04034b50);
  const n2 = buf.readUInt16LE(local + 26);
  assert.equal(buf.slice(local + 30, local + 30 + n2).toString("utf8"), "customers.csv");
  const size = buf.readUInt32LE(local + 18);
  assert.equal(buf.slice(local + 30 + n2, local + 30 + n2 + size).toString("utf8"), "id,name\r\n1,Zoë");
});

test("permsFor gives admins everything and follows the owner's switches", () => {
  const stored = { staff: { "data.export": true, "records.delete": false } };
  const admin = permsFor("admin", stored);
  assert.ok(Object.values(admin).every(Boolean));
  const staff = permsFor("staff", stored);
  assert.equal(staff["data.export"], true);
  assert.equal(staff["records.delete"], false);
  assert.equal(staff["reports.finance"], false);
  const manager = permsFor("manager", null);
  assert.equal(manager["audit.view"], true);
  // appCan reads the switches carried on the user when no table is passed
  assert.equal(appCan({ role: "staff", perms: staff }, "data.export"), true);
  assert.equal(appCan({ role: "staff", perms: staff }, "records.delete"), false);
  // and an explicit table wins
  assert.equal(appCan({ role: "staff", perms: staff }, "records.delete", mergePerms(null)), true);
});

test("auditFilters cleans what arrives in the URL", () => {
  const f = auditFilters({ who: "7", area: "order", action: "deleted", from: "2026-12-31", to: "2026-12-01", q: "  rose  ", page: "3" });
  assert.equal(f.whoId, 7);
  assert.equal(f.area, "order");
  assert.equal(f.action, "deleted");
  assert.equal(f.from, "2026-12-01"); // swapped into order
  assert.equal(f.to, "2026-12-31");
  assert.equal(f.q, "rose");
  assert.equal(f.page, 3);
  const junk = auditFilters({ area: "nope", action: "drop table", from: "yesterday", who: "x" });
  assert.equal(junk.area, null);
  assert.equal(junk.action, null);
  assert.equal(junk.from, null);
  assert.equal(junk.whoId, null);
  assert.equal(isFiltered(junk), false);
  // sign-ins only know two actions
  assert.equal(auditFilters({ area: "signin", action: "deleted" }).action, null);
  assert.equal(auditFilters({ area: "signin", action: "failed" }).action, "failed");
  assert.equal(auditFilters({ who: "system" }).system, true);
});

test("auditQuery round-trips a filter", () => {
  const f = auditFilters({ who: "3", area: "invoice", q: "INV-0042", page: "2" });
  const again = auditFilters(Object.fromEntries(new URLSearchParams(auditQuery(f))));
  assert.deepEqual(again, f);
  assert.equal(auditQuery(f, { page: 1 }).includes("page="), false);
});

test("audit rows link to the record, or to the trash once it's deleted", () => {
  assert.equal(recordHref("order", 57, "updated"), "/orders/57");
  assert.equal(recordHref("order", 57, "deleted"), "/settings?tab=trash");
  assert.equal(recordHref("invoice", 9, "created"), "/invoices?open=9");
  assert.equal(recordHref("deal", 4, "restored"), "/crm/opportunities/4");
  assert.equal(recordHref("order", 57, "purged"), null);
  assert.equal(actionTone("deleted"), "bad");
  assert.equal(actionTone("exported"), "warn");
  assert.equal(actionTone("created"), "ok");
  assert.equal(areaLabel("business"), "Businesses");
  assert.equal(areaLabel("backup"), "Reports & downloads");
});
