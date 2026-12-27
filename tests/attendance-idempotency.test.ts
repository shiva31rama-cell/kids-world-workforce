import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { CONSUME_FACE_ATTENDANCE_CHALLENGE_SQL } from "../server/utils/workforce.ts";

const migration = readFileSync(
  new URL("../migrations/0015_face_attendance_confirmation_idempotency.sql", import.meta.url),
  "utf8",
);

function attendanceDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE employees (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL,
      status TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE TABLE attendance_days (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      work_date TEXT NOT NULL,
      check_in_at TEXT,
      check_out_at TEXT
    );
    CREATE TABLE face_scan_challenges (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT
    );
    CREATE TABLE attendance_events (
      id TEXT PRIMARY KEY,
      face_challenge_id TEXT
    );
    INSERT INTO employees(id,branch_id,status,deleted_at)
      VALUES('employee-1','branch-1','active',NULL);
  `);
  db.exec(migration);
  return db;
}

function createChallenge(db: DatabaseSync, id: string, eventType: "check_in" | "check_out") {
  db.prepare(`
    INSERT INTO face_scan_challenges(id,employee_id,branch_id,actor_user_id,event_type,expires_at,used_at)
    VALUES(?,?,?,?,?,?,NULL)
  `).run(id, "employee-1", "branch-1", "operator-1", eventType, "2099-12-31T23:59:59.000Z");
}

function consume(db: DatabaseSync, challengeId: string, eventType: "check_in" | "check_out", date: string) {
  return db.prepare(CONSUME_FACE_ATTENDANCE_CHALLENGE_SQL).run(
    "2026-12-27T09:00:00.000Z",
    challengeId,
    "branch-1",
    "operator-1",
    "2026-12-27T09:00:00.000Z",
    eventType,
    date,
    date,
  );
}

test("failed face-confirmation batch rolls challenge consumption back so the operator can retry", () => {
  const db = attendanceDb();
  try {
    createChallenge(db, "challenge-checkin", "check_in");
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = consume(db, "challenge-checkin", "check_in", "2026-12-27");
      assert.equal(result.changes, 1);
      db.prepare("INSERT INTO attendance_events(id,face_challenge_id) VALUES(?,?)")
        .run("event-first", "challenge-checkin");
      // Simulate a later statement in the same D1 batch failing.
      assert.throws(
        () => db.prepare("INSERT INTO attendance_events(id,face_challenge_id) VALUES(?,?)")
          .run("event-duplicate", "challenge-checkin"),
        /UNIQUE constraint failed/,
      );
    } finally {
      db.exec("ROLLBACK");
    }

    const challenge = db.prepare("SELECT used_at FROM face_scan_challenges WHERE id=?").get("challenge-checkin");
    assert.equal(challenge?.used_at, null);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM attendance_events").get()?.count, 0);

    db.exec("BEGIN IMMEDIATE");
    const retry = consume(db, "challenge-checkin", "check_in", "2026-12-27");
    assert.equal(retry.changes, 1);
    db.prepare("INSERT INTO attendance_days(id,employee_id,branch_id,work_date,check_in_at) VALUES(?,?,?,?,?)")
      .run("attendance-1", "employee-1", "branch-1", "2026-12-27", "2026-12-27T09:00:00.000Z");
    db.prepare("INSERT INTO attendance_events(id,face_challenge_id) VALUES(?,?)")
      .run("event-retry", "challenge-checkin");
    db.exec("COMMIT");

    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM attendance_days").get()?.count, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM attendance_events").get()?.count, 1);
    assert.equal(consume(db, "challenge-checkin", "check_in", "2026-12-27").changes, 0);
  } finally {
    db.close();
  }
});

test("face check-out challenge is branch-, operator-, employee- and attendance-state bound", () => {
  const db = attendanceDb();
  try {
    db.prepare("INSERT INTO attendance_days(id,employee_id,branch_id,work_date,check_in_at,check_out_at) VALUES(?,?,?,?,?,NULL)")
      .run("attendance-1", "employee-1", "branch-1", "2026-12-27", "2026-12-27T09:00:00.000Z");
    createChallenge(db, "challenge-checkout", "check_out");

    const wrongBranch = db.prepare(CONSUME_FACE_ATTENDANCE_CHALLENGE_SQL).run(
      "2026-12-27T18:00:00.000Z", "challenge-checkout", "branch-2", "operator-1",
      "2026-12-27T18:00:00.000Z", "check_out", "2026-12-27", "2026-12-27",
    );
    const wrongOperator = db.prepare(CONSUME_FACE_ATTENDANCE_CHALLENGE_SQL).run(
      "2026-12-27T18:00:00.000Z", "challenge-checkout", "branch-1", "operator-2",
      "2026-12-27T18:00:00.000Z", "check_out", "2026-12-27", "2026-12-27",
    );
    assert.equal(wrongBranch.changes, 0);
    assert.equal(wrongOperator.changes, 0);

    assert.equal(consume(db, "challenge-checkout", "check_out", "2026-12-27").changes, 1);
    db.prepare("UPDATE attendance_days SET check_out_at=? WHERE id=? AND check_out_at IS NULL")
      .run("2026-12-27T18:00:00.000Z", "attendance-1");
    db.prepare("INSERT INTO attendance_events(id,face_challenge_id) VALUES(?,?)")
      .run("checkout-event", "challenge-checkout");
    assert.equal(consume(db, "challenge-checkout", "check_out", "2026-12-27").changes, 0);

    assert.throws(
      () => db.prepare("INSERT INTO attendance_events(id,face_challenge_id) VALUES(?,?)")
        .run("duplicate-checkout-event", "challenge-checkout"),
      /UNIQUE constraint failed/,
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM attendance_events").get()?.count, 1);
  } finally {
    db.close();
  }
});

test("face check-in challenges reject employees that are no longer active", () => {
  const db = attendanceDb();
  try {
    createChallenge(db, "challenge-inactive", "check_in");
    db.prepare("UPDATE employees SET deleted_at=? WHERE id=?")
      .run("2026-12-27T08:00:00.000Z", "employee-1");

    assert.equal(consume(db, "challenge-inactive", "check_in", "2026-12-27").changes, 0);
    assert.equal(db.prepare("SELECT used_at FROM face_scan_challenges WHERE id=?").get("challenge-inactive")?.used_at, null);
  } finally {
    db.close();
  }
});
