import { test } from "node:test";
import assert from "node:assert/strict";
import { addBusinessDays, cadenceDue, nextOccurrence, mothersDay, periodRange, addDays } from "../lib/dates.js";
import { parseCSV, guessMapping } from "../lib/csv.js";

test("cadence day 1 is the start date; business days skip weekends", () => {
  assert.equal(cadenceDue("2026-12-11", 1, true), "2026-12-11");   // Friday
  assert.equal(cadenceDue("2026-12-11", 2, true), "2026-12-14");   // → Monday
  assert.equal(cadenceDue("2026-12-12", 1, true), "2026-12-14");   // Saturday start rolls to Monday
  assert.equal(cadenceDue("2026-12-11", 2, false), "2026-12-12");
  assert.equal(addBusinessDays("2026-12-07", 5), "2026-12-14");
});

test("occasion next occurrence rolls into next year", () => {
  assert.equal(nextOccurrence("05-14", "2026-12-08"), "2027-05-14");
  assert.equal(nextOccurrence("12-20", "2026-12-08"), "2026-12-20");
  assert.equal(nextOccurrence("bad", "2026-12-08"), "");
});

test("Mother's Day (Canada) is the second Sunday of May", () => {
  assert.equal(mothersDay(2026), "2026-05-10");
  assert.equal(mothersDay(2027), "2027-05-09");
});

test("period ranges", () => {
  assert.deepEqual(periodRange("weekly", "2026-12-09"), ["2026-12-07", "2026-12-14"]);
  assert.deepEqual(periodRange("quarterly", "2026-12-09"), ["2026-10-01", "2027-01-01"]);
  assert.deepEqual(periodRange("monthly", "2026-12-09"), ["2026-12-01", "2027-01-01"]);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("CSV parser handles quotes, commas, CRLF and BOM", () => {
  const { headers, rows } = parseCSV('﻿Company Name,Notes\r\n"Hotel X, Mississauga","said ""call back"""\r\nCafe Y,\r\n\r\n');
  assert.deepEqual(headers, ["Company Name", "Notes"]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0][0], "Hotel X, Mississauga");
  assert.equal(rows[0][1], 'said "call back"');
});

test("ZoomInfo headers map automatically", () => {
  const m = guessMapping(["Company Name", "First Name", "Last Name", "Job Title", "Email Address", "Direct Phone Number", "Website", "Primary Industry"], "b2b");
  assert.deepEqual(m, ["name", "contact_first_name", "contact_last_name", "contact_title", "contact_email", "contact_phone", "website", "industry"]);
});
