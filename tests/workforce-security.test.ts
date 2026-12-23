import assert from "node:assert/strict";
import test from "node:test";
import { branchForWorkDate, canAccessEmployeeFile, hasConfiguredWorkplaceLocation } from "../server/utils/workforce.ts";

test("Admin file access is limited to the active branch", () => {
  assert.equal(canAccessEmployeeFile("admin", null, "emp-a", "branch-1", "branch-1"), true);
  assert.equal(canAccessEmployeeFile("admin", null, "emp-a", "branch-2", "branch-1"), false);
  assert.equal(canAccessEmployeeFile("admin", null, "emp-a", null, "branch-1"), false);
});

test("Employee file access requires ownership and active branch", () => {
  assert.equal(canAccessEmployeeFile("employee", "emp-a", "emp-a", "branch-1", "branch-1"), true);
  assert.equal(canAccessEmployeeFile("employee", "emp-a", "emp-b", "branch-1", "branch-1"), false);
  assert.equal(canAccessEmployeeFile("employee", "emp-a", "emp-a", "branch-2", "branch-1"), false);
});

test("Branch history returns the branch active on the requested work date", () => {
  const employee = { branch_id: "branch-2" };
  const history = [
    { from_branch_id: null, to_branch_id: "branch-1", changed_at: "2025-01-01T08:00:00.000Z" },
    { from_branch_id: "branch-1", to_branch_id: "branch-2", changed_at: "2026-05-12T09:00:00.000Z" },
    { from_branch_id: "branch-2", to_branch_id: "branch-1", changed_at: "2026-10-03T09:00:00.000Z" },
  ];
  assert.equal(branchForWorkDate(employee, history, "2026-05-11"), "branch-1");
  assert.equal(branchForWorkDate(employee, history, "2026-05-12"), "branch-2");
  assert.equal(branchForWorkDate(employee, history, "2026-10-02"), "branch-2");
  assert.equal(branchForWorkDate(employee, history, "2026-10-03"), "branch-1");
});

test("Branch lookup safely handles employees without migration history", () => {
  assert.equal(branchForWorkDate({ branch_id: "branch-2" }, [], "2026-12-23"), "branch-2");
  assert.equal(branchForWorkDate({ branch_id: null }, [], "2026-12-23"), null);
});

test("Workplace GPS is configured only when both finite coordinates exist", () => {
  assert.equal(hasConfiguredWorkplaceLocation(undefined), false);
  assert.equal(hasConfiguredWorkplaceLocation(null), false);
  assert.equal(hasConfiguredWorkplaceLocation({ latitude: null, longitude: null }), false);
  assert.equal(hasConfiguredWorkplaceLocation({ latitude: 16.5449, longitude: null }), false);
  assert.equal(hasConfiguredWorkplaceLocation({ latitude: 16.5449, longitude: 81.5212 }), true);
  assert.equal(hasConfiguredWorkplaceLocation({ latitude: 0, longitude: 0 }), true);
  assert.equal(hasConfiguredWorkplaceLocation({ latitude: "16.5", longitude: "81.5" }), false);
  assert.equal(hasConfiguredWorkplaceLocation({ latitude: Number.NaN, longitude: 81 }), false);
});

test("Branch transfer date is interpreted in the branch timezone, not UTC", () => {
  const employee = { branch_id: "branch-2" };
  const history = [
    { from_branch_id: null, to_branch_id: "branch-1", changed_at: "2025-01-01T08:00:00.000Z" },
    { from_branch_id: "branch-1", to_branch_id: "branch-2", changed_at: "2026-05-11T20:00:00.000Z" },
  ];
  // 20:00 UTC on May 11 is 01:30 on May 12 in India.
  assert.equal(branchForWorkDate(employee, history, "2026-05-11", "Asia/Kolkata"), "branch-1");
  assert.equal(branchForWorkDate(employee, history, "2026-05-12", "Asia/Kolkata"), "branch-2");
  assert.equal(branchForWorkDate(employee, history, "2026-05-11", "UTC"), "branch-2");
});

test("Invalid branch history timestamps do not change the inferred branch", () => {
  const employee = { branch_id: "branch-2" };
  const history = [
    { from_branch_id: null, to_branch_id: "branch-1", changed_at: "2025-01-01T08:00:00.000Z" },
    { from_branch_id: "branch-1", to_branch_id: "branch-2", changed_at: "not-a-timestamp" },
  ];
  assert.equal(branchForWorkDate(employee, history, "2026-12-23", "Asia/Kolkata"), "branch-1");
});
