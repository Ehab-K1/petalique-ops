import { test } from "node:test";
import assert from "node:assert/strict";
import { can, canTouch, ownerScope } from "../lib/permissions.js";

const admin = { id: 1, role: "admin" };
const manager = { id: 2, role: "manager" };
const staff = { id: 3, role: "staff" };

test("admin can do everything, including owner-only settings", () => {
  for (const p of ["crm.view_all", "crm.configure", "crm.targets", "crm.pricing", "crm.export", "crm.settings_financial", "crm.permissions"]) {
    assert.equal(can(admin, p, {}), true, p);
  }
});

test("manager runs the sales floor but can't change margins or permissions", () => {
  assert.equal(can(manager, "crm.view_all", {}), true);
  assert.equal(can(manager, "crm.targets", {}), true);
  assert.equal(can(manager, "crm.contracts", {}), true);
  assert.equal(can(manager, "crm.settings_financial", {}), false);
  assert.equal(can(manager, "crm.permissions", {}), false);
});

test("staff defaults are restrictive and follow the owner's switches", () => {
  assert.equal(can(staff, "crm.view_all", {}), false);
  assert.equal(can(staff, "crm.export", {}), false);
  assert.equal(can(staff, "crm.pricing", {}), false);
  assert.equal(can(staff, "crm.reassign", {}), false);
  assert.equal(can(staff, "crm.view_all", { staff_view_all: true }), true);
  assert.equal(can(staff, "crm.export", { staff_can_export: true }), true);
  assert.equal(can(staff, "crm.configure", { staff_view_all: true }), false);
});

test("record access: own, unassigned, or assigned — never someone else's", () => {
  assert.equal(canTouch(staff, {}, { owner_id: 3 }), true);
  assert.equal(canTouch(staff, {}, { owner_id: null }), true);
  assert.equal(canTouch(staff, {}, { owner_id: 1 }), false);
  assert.equal(canTouch(staff, {}, { assignee_id: 3 }, "assignee_id"), true);
  assert.equal(canTouch(staff, {}, { assignee_id: 9 }, "assignee_id"), false);
  assert.equal(canTouch(manager, {}, { owner_id: 1 }), true);
  assert.equal(canTouch(staff, {}, null), false);
});

test("list scope", () => {
  assert.equal(ownerScope(admin, {}), null);
  assert.equal(ownerScope(staff, {}), 3);
  assert.equal(ownerScope(staff, { staff_view_all: true }), null);
});
