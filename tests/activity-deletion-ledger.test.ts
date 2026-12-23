import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { ACTIVITY_DELETION_LEDGER_INSERT_SQL, ACTIVE_FACE_CONFIRM_EMPLOYEE_QUERY } from "../server/utils/workforce.ts";

test("permanent activity deletion writes a durable append-only ledger before deleting the event", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE branches (id TEXT PRIMARY KEY);
      CREATE TABLE users (id TEXT PRIMARY KEY);
      CREATE TABLE audit_events (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_by TEXT
      );
      INSERT INTO branches(id) VALUES ('branch-1');
      INSERT INTO users(id) VALUES ('admin-1');
    `);

    const migration = readFileSync(
      new URL("../migrations/0014_media_cleanup_and_activity_deletion_ledger.sql", import.meta.url),
      "utf8",
    );
    db.exec(migration);

    db.prepare(`
      INSERT INTO audit_events(id,branch_id,action,entity_type,created_at,deleted_at,deleted_by)
      VALUES(?,?,?,?,?,?,?)
    `).run(
      "event-1",
      "branch-1",
      "Employee profile changed",
      "employee",
      "2026-12-23T10:00:00.000Z",
      "2026-12-23T11:00:00.000Z",
      "admin-1",
    );

    const inserted = db.prepare(ACTIVITY_DELETION_LEDGER_INSERT_SQL).run(
      "ledger-1",
      "admin-1",
      "Administrator",
      "Duplicate test record",
      "2026-12-23T12:00:00.000Z",
      "event-1",
      "branch-1",
    );
    assert.equal(inserted.changes, 1);

    const removed = db.prepare(`
      DELETE FROM audit_events
      WHERE id=? AND branch_id=? AND deleted_at IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM activity_deletion_ledger
          WHERE id=? AND branch_id=?
        )
    `).run("event-1", "branch-1", "ledger-1", "branch-1");
    assert.equal(removed.changes, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE id='event-1'").get()?.count, 0);

    const ledger = db.prepare(`
      SELECT target_event_id,target_action,target_entity_type,target_created_at,
             deleted_by,deleted_by_name,reason
      FROM activity_deletion_ledger WHERE id=?
    `).get("ledger-1");
    assert.deepEqual({ ...ledger }, {
      target_event_id: "event-1",
      target_action: "Employee profile changed",
      target_entity_type: "employee",
      target_created_at: "2026-12-23T10:00:00.000Z",
      deleted_by: "admin-1",
      deleted_by_name: "Administrator",
      reason: "Duplicate test record",
    });

    assert.throws(
      () => db.prepare("UPDATE activity_deletion_ledger SET reason='changed' WHERE id='ledger-1'").run(),
      /append-only/,
    );
    assert.throws(
      () => db.prepare("DELETE FROM activity_deletion_ledger WHERE id='ledger-1'").run(),
      /append-only/,
    );
  } finally {
    db.close();
  }
});

test("activity deletion ledger cannot be created for an active or cross-branch event", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE branches (id TEXT PRIMARY KEY);
      CREATE TABLE users (id TEXT PRIMARY KEY);
      CREATE TABLE audit_events (
        id TEXT PRIMARY KEY, branch_id TEXT NOT NULL, action TEXT NOT NULL,
        entity_type TEXT NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT, deleted_by TEXT
      );
      INSERT INTO branches(id) VALUES ('branch-1'),('branch-2');
      INSERT INTO users(id) VALUES ('admin-1');
    `);
    db.exec(readFileSync(
      new URL("../migrations/0014_media_cleanup_and_activity_deletion_ledger.sql", import.meta.url),
      "utf8",
    ));
    db.prepare(`
      INSERT INTO audit_events(id,branch_id,action,entity_type,created_at,deleted_at)
      VALUES('active-event','branch-1','Active event','test','2026-12-23T10:00:00.000Z',NULL),
            ('other-branch-event','branch-2','Other branch event','test','2026-12-23T10:00:00.000Z','2026-12-23T11:00:00.000Z')
    `).run();

    const active = db.prepare(ACTIVITY_DELETION_LEDGER_INSERT_SQL).run(
      "ledger-active", "admin-1", "Administrator", "Not trashed", "2026-12-23T12:00:00.000Z", "active-event", "branch-1",
    );
    const crossBranch = db.prepare(ACTIVITY_DELETION_LEDGER_INSERT_SQL).run(
      "ledger-cross", "admin-1", "Administrator", "Wrong branch", "2026-12-23T12:00:00.000Z", "other-branch-event", "branch-1",
    );
    assert.equal(active.changes, 0);
    assert.equal(crossBranch.changes, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM activity_deletion_ledger").get()?.count, 0);
  } finally {
    db.close();
  }
});

test("face confirmation cannot punch an employee moved to Trash after matching", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE employees (
        id TEXT PRIMARY KEY, employee_code TEXT, full_name TEXT, designation TEXT,
        status TEXT, joined_on TEXT, branch_id TEXT, employment_type TEXT,
        shift_start_override TEXT, shift_end_override TEXT,
        late_deduction_override_paise INTEGER, staff_category TEXT,
        staff_subcategory TEXT, deleted_at TEXT
      );
      INSERT INTO employees(id,employee_code,full_name,designation,status,joined_on,branch_id,employment_type,staff_category,staff_subcategory,deleted_at)
      VALUES
        ('active','KW-0001','Active Staff','Staff','active','2026-01-01','branch-1','full_time','service','',NULL),
        ('trashed','KW-0002','Trashed Staff','Staff','active','2026-01-01','branch-1','full_time','service','','2026-12-23T10:00:00.000Z'),
        ('inactive','KW-0003','Inactive Staff','Staff','inactive','2026-01-01','branch-1','full_time','service','',''),
        ('other-branch','KW-0004','Other Branch','Staff','active','2026-01-01','branch-2','full_time','service','','');
    `);
    assert.equal(db.prepare(ACTIVE_FACE_CONFIRM_EMPLOYEE_QUERY).get("active", "branch-1")?.id, "active");
    assert.equal(db.prepare(ACTIVE_FACE_CONFIRM_EMPLOYEE_QUERY).get("trashed", "branch-1"), undefined);
    assert.equal(db.prepare(ACTIVE_FACE_CONFIRM_EMPLOYEE_QUERY).get("inactive", "branch-1"), undefined);
    assert.equal(db.prepare(ACTIVE_FACE_CONFIRM_EMPLOYEE_QUERY).get("other-branch", "branch-1"), undefined);
  } finally {
    db.close();
  }
});
