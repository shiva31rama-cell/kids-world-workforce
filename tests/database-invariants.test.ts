import assert from "node:assert/strict";
import { ADMIN_ATTENDANCE_CORRECTION_UPDATE_SQL, APPROVED_REQUEST_ATTENDANCE_CORRECTION_UPDATE_SQL } from "../server/utils/workforce.ts";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

function migratedDatabase(migrationCount = 16): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const migrationDirectory = new URL("../migrations/", import.meta.url);
  const migrations = readdirSync(migrationDirectory)
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  assert.equal(migrations.length, 16, "The complete migration chain through 0016 must be present.");
  assert.ok(migrationCount >= 1 && migrationCount <= migrations.length, "A valid migration checkpoint is required.");
  for (const migration of migrations.slice(0, migrationCount)) {
    db.exec(readFileSync(new URL("../migrations/" + migration, import.meta.url), "utf8"));
  }
  return db;
}

function addUser(db: DatabaseSync, id: string, role: "admin" | "employee" = "employee") {
  db.prepare(`
    INSERT INTO users(id,employee_id,email,full_name,role,password_hash,is_active,must_change_password,created_at,updated_at)
    VALUES(?,NULL,?,?,?,'test-hash',1,1,'2026-12-23T00:00:00.000Z','2026-12-23T00:00:00.000Z')
  `).run(id, id + "@example.test", id, role);
}

test("all additive migrations preserve two isolated branch settings and operator limits", () => {
  const db = migratedDatabase();
  try {
    const branches = db.prepare("SELECT id FROM branches ORDER BY id").all().map((row: any) => row.id);
    assert.deepEqual(branches, ["branch-1", "branch-2"]);

    const branchTwo = db.prepare("SELECT latitude,longitude FROM branch_settings WHERE branch_id='branch-2'").get();
    assert.equal(branchTwo?.latitude, null);
    assert.equal(branchTwo?.longitude, null);

    addUser(db, "admin", "admin");
    addUser(db, "operator-1");
    addUser(db, "operator-2");
    addUser(db, "operator-3");

    const grant = db.prepare(`
      INSERT INTO attendance_operator_access(user_id,granted_by,granted_at,revoked_at,branch_id)
      VALUES(?,?,?,NULL,?)
    `);
    grant.run("operator-1", "admin", "2026-12-23T10:00:00.000Z", "branch-1");
    assert.throws(
      () => grant.run("operator-2", "admin", "2026-12-23T10:01:00.000Z", "branch-1"),
      /UNIQUE constraint failed/,
    );

    // The same business can authorize one operator in each branch independently.
    grant.run("operator-3", "admin", "2026-12-23T10:02:00.000Z", "branch-2");
    db.prepare("UPDATE attendance_operator_access SET revoked_at=? WHERE user_id=? AND branch_id=?")
      .run("2026-12-23T10:03:00.000Z", "operator-1", "branch-1");
    grant.run("operator-2", "admin", "2026-12-23T10:04:00.000Z", "branch-1");

    const active = db.prepare(`
      SELECT branch_id,COUNT(*) AS count
      FROM attendance_operator_access
      WHERE revoked_at IS NULL
      GROUP BY branch_id ORDER BY branch_id
    `).all();
    assert.deepEqual(active.map((row: any) => [row.branch_id, row.count]), [
      ["branch-1", 1],
      ["branch-2", 1],
    ]);
  } finally {
    db.close();
  }
});

test("media cleanup outbox survives employee-row deletion for retry after R2 failures", () => {
  const db = migratedDatabase();
  try {
    addUser(db, "admin", "admin");
    db.prepare(`
      INSERT INTO employees(id,employee_code,full_name,email,designation,joined_on,daily_wage_paise,status,created_at,updated_at,branch_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      "employee-already-purged",
      "KW-9001",
      "Temporary Employee",
      "temporary@example.test",
      "Staff",
      "2026-01-01",
      100000,
      "active",
      "2026-12-23T09:00:00.000Z",
      "2026-12-23T09:00:00.000Z",
      "branch-1",
    );
    db.prepare(`
      INSERT INTO media_cleanup_jobs(id,branch_id,employee_id,storage_key,created_by,created_at)
      VALUES(?,?,?,?,?,?)
    `).run(
      "cleanup-1",
      "branch-1",
      "employee-already-purged",
      "face-samples/employee-already-purged/left.webp",
      "admin",
      "2026-12-23T10:00:00.000Z",
    );
    db.prepare("DELETE FROM employees WHERE id=?").run("employee-already-purged");

    const pending = db.prepare("SELECT employee_id,storage_key,attempts,completed_at FROM media_cleanup_jobs WHERE id='cleanup-1'").get();
    assert.equal(pending?.employee_id, "employee-already-purged");
    assert.equal(pending?.storage_key, "face-samples/employee-already-purged/left.webp");
    assert.equal(pending?.attempts, 0);
    assert.equal(pending?.completed_at, null);
  } finally {
    db.close();
  }
});

test("manual attendance stores no fabricated GPS and requires a reason", () => {
  const db = migratedDatabase();
  try {
    addUser(db, "admin-manual", "admin");
    db.prepare(`
      INSERT INTO employees(id,employee_code,full_name,email,designation,joined_on,daily_wage_paise,status,created_at,updated_at,branch_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      "manual-employee",
      "KW-9002",
      "Manual Employee",
      "manual@example.test",
      "Staff",
      "2026-01-01",
      100000,
      "active",
      "2026-12-27T08:00:00.000Z",
      "2026-12-27T08:00:00.000Z",
      "branch-1",
    );

    db.prepare(`
      INSERT INTO attendance_days(
        id,employee_id,branch_id,work_date,state,check_in_at,
        check_in_latitude,check_in_longitude,check_in_accuracy,check_in_distance_meters,
        check_in_method,check_in_manual_reason,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,NULL,NULL,NULL,NULL,'manual',?,?,?)
    `).run(
      "manual-attendance",
      "manual-employee",
      "branch-1",
      "2026-12-27",
      "present",
      "2026-12-27T09:00:00.000Z",
      "Camera unavailable; paper register verified by operator.",
      "2026-12-27T09:01:00.000Z",
      "2026-12-27T09:01:00.000Z",
    );

    const manualIn = db.prepare("SELECT check_in_method,check_in_manual_reason,check_in_latitude,check_in_longitude FROM attendance_days WHERE id=?").get("manual-attendance");
    assert.equal(manualIn?.check_in_method, "manual");
    assert.equal(manualIn?.check_in_latitude, null);
    assert.equal(manualIn?.check_in_longitude, null);
    assert.match(String(manualIn?.check_in_manual_reason), /paper register/);

    assert.throws(
      () => db.prepare("UPDATE attendance_days SET check_in_latitude=17.0 WHERE id=?").run("manual-attendance"),
      /CHECK constraint failed/,
    );

    db.prepare(`
      UPDATE attendance_days
      SET check_out_at=?,check_out_method='manual',check_out_manual_reason=?
      WHERE id=? AND check_out_at IS NULL
    `).run(
      "2026-12-27T18:00:00.000Z",
      "GPS was unavailable; closing time confirmed by branch operator.",
      "manual-attendance",
    );
    const manualOut = db.prepare("SELECT check_out_method,check_out_manual_reason,check_out_latitude FROM attendance_days WHERE id=?").get("manual-attendance");
    assert.equal(manualOut?.check_out_method, "manual");
    assert.equal(manualOut?.check_out_latitude, null);
    assert.match(String(manualOut?.check_out_manual_reason), /GPS was unavailable/);

    assert.throws(
      () => db.prepare(`
        INSERT INTO attendance_days(
          id,employee_id,branch_id,work_date,state,check_in_at,
          check_in_method,check_in_manual_reason,created_at,updated_at
        ) VALUES('bad-manual','manual-employee','branch-1','2026-12-28','present','2026-12-28T09:00:00.000Z','manual','',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
      `).run(),
      /CHECK constraint failed/,
    );
  } finally {
    db.close();
  }
});


test("migration 0016 preserves records and labels Face only with a matching face-confirm event", () => {
  const db = migratedDatabase(15);
  try {
    addUser(db, "migration-admin", "admin");
    const addEmployee = db.prepare(`
      INSERT INTO employees(
        id,employee_code,full_name,email,designation,joined_on,daily_wage_paise,
        status,created_at,updated_at,branch_id
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    `);
    addEmployee.run(
      "migration-employee-1",
      "KW-9101",
      "Face Attendance Employee",
      "face-migration@example.test",
      "Staff",
      "2026-01-01",
      100000,
      "active",
      "2026-12-20T08:00:00.000Z",
      "2026-12-20T08:00:00.000Z",
      "branch-1",
    );
    addEmployee.run(
      "migration-employee-2",
      "KW-9102",
      "Legacy Checkout Employee",
      "legacy-migration@example.test",
      "Staff",
      "2026-01-01",
      100000,
      "active",
      "2026-12-20T08:00:00.000Z",
      "2026-12-20T08:00:00.000Z",
      "branch-1",
    );

    const insertAttendance = db.prepare(`
      INSERT INTO attendance_days(
        id,employee_id,branch_id,work_date,state,check_in_at,
        check_in_latitude,check_in_longitude,check_in_accuracy,check_in_distance_meters,
        check_in_evidence_key,check_out_at,check_out_latitude,check_out_longitude,
        check_out_accuracy,check_out_distance_meters,check_out_evidence_key,
        created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    insertAttendance.run(
      "face-record",
      "migration-employee-1",
      "branch-1",
      "2026-12-20",
      "present",
      "2026-12-20T09:00:00.000Z",
      16.5401,
      81.5201,
      8,
      12,
      null,
      "2026-12-20T18:00:00.000Z",
      16.5402,
      81.5202,
      9,
      13,
      null,
      "2026-12-20T09:00:00.000Z",
      "2026-12-20T18:00:00.000Z",
    );
    insertAttendance.run(
      "legacy-checkout-record",
      "migration-employee-2",
      "branch-1",
      "2026-12-20",
      "late",
      "2026-12-20T09:30:00.000Z",
      16.5411,
      81.5211,
      11,
      16,
      null,
      "2026-12-20T18:05:00.000Z",
      null,
      null,
      null,
      null,
      null,
      "2026-12-20T09:30:00.000Z",
      "2026-12-20T18:05:00.000Z",
    );

    const insertFaceEvent = db.prepare(`
      INSERT INTO attendance_events(
        id,employee_id,branch_id,work_date,event_type,occurred_at,
        latitude,longitude,accuracy_meters,distance_meters,evidence_key,
        actor_user_id,metadata_json
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    insertFaceEvent.run(
      "face-check-in-event","migration-employee-1","branch-1","2026-12-20","check_in",
      "2026-12-20T09:00:00.000Z",16.5401,81.5201,8,12,null,"migration-admin",'{"method":"face-match"}'
    );
    insertFaceEvent.run(
      "face-check-out-event","migration-employee-1","branch-1","2026-12-20","check_out",
      "2026-12-20T18:00:00.000Z",16.5402,81.5202,9,13,null,"migration-admin",'{"method":"face-match"}'
    );
    insertFaceEvent.run(
      "legacy-gps-event","migration-employee-2","branch-1","2026-12-20","check_in",
      "2026-12-20T09:30:00.000Z",16.5411,81.5211,11,16,null,"migration-admin",'{"state":"late"}'
    );

    db.exec(readFileSync(
      new URL("../migrations/0016_manual_attendance_fallback.sql", import.meta.url),
      "utf8",
    ));

    const records = db.prepare(`
      SELECT id,employee_id,branch_id,work_date,state,check_in_at,check_in_latitude,
             check_in_longitude,check_in_accuracy,check_in_distance_meters,
             check_out_at,check_out_latitude,check_out_longitude,check_out_accuracy,
             check_out_distance_meters,check_in_method,check_out_method,
             check_in_manual_reason,check_out_manual_reason
      FROM attendance_days ORDER BY id
    `).all();
    assert.equal(records.length, 2);

    const face = records[0];
    assert.equal(face?.id, "face-record");
    assert.equal(face?.check_in_method, "face");
    assert.equal(face?.check_out_method, "face");
    assert.equal(face?.check_in_latitude, 16.5401);
    assert.equal(face?.check_out_latitude, 16.5402);
    assert.equal(face?.check_in_manual_reason, null);
    assert.equal(face?.check_out_manual_reason, null);

    const legacy = records[1];
    assert.equal(legacy?.id, "legacy-checkout-record");
    assert.equal(legacy?.check_in_method, "legacy");
    assert.equal(legacy?.check_out_method, "legacy");
    assert.equal(legacy?.check_out_at, "2026-12-20T18:05:00.000Z");
    assert.equal(legacy?.check_out_latitude, null);
    assert.equal(legacy?.check_out_manual_reason, null);
  } finally {
    db.close();
  }
});

test("Admin correction adding a missing checkout stores a reasoned manual source without GPS", () => {
  const db = migratedDatabase();
  try {
    addUser(db, "admin-checkout", "admin");
    db.prepare(`
      INSERT INTO employees(id,employee_code,full_name,email,designation,joined_on,daily_wage_paise,status,created_at,updated_at,branch_id)
      VALUES('correct-employee','KW-9201','Correction Employee','correct@example.test','Staff','2026-01-01',100000,'active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'branch-1')
    `).run();
    db.prepare(`
      INSERT INTO attendance_days(id,employee_id,branch_id,work_date,state,check_in_at,
        check_in_latitude,check_in_longitude,check_in_accuracy,check_in_distance_meters,
        check_in_method,created_at,updated_at)
      VALUES('correct-day','correct-employee','branch-1','2026-12-27','present','2026-12-27T09:00:00.000Z',
        16.54,81.52,8,10,'face',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
    `).run();

    const updated = db.prepare(ADMIN_ATTENDANCE_CORRECTION_UPDATE_SQL).run(
      "2026-12-27T09:00:00.000Z","present","2026-12-27T18:00:00.000Z",
      "2026-12-27T18:00:00.000Z","2026-12-27T18:00:00.000Z","2026-12-27T18:00:00.000Z",
      "2026-12-27T18:00:00.000Z","2026-12-27T18:00:00.000Z","2026-12-27T18:00:00.000Z",
      "2026-12-27T18:00:00.000Z",
      "Administrator corrected checkout after checking the signed paper register.",
      "2026-12-27T19:00:00.000Z","correct-day","branch-1",
      "2026-12-27T09:00:00.000Z",null,
    );
    assert.equal(updated.changes,1);
    const row=db.prepare("SELECT check_out_at,check_out_method,check_out_manual_reason,check_out_latitude FROM attendance_days WHERE id='correct-day'").get();
    assert.equal(row?.check_out_at,"2026-12-27T18:00:00.000Z");
    assert.equal(row?.check_out_method,"manual");
    assert.equal(row?.check_out_latitude,null);
    assert.match(String(row?.check_out_manual_reason),/signed paper register/);
  } finally { db.close(); }
});

test("Approved employee correction adding a missing checkout stores manual provenance", () => {
  const db = migratedDatabase();
  try {
    addUser(db,"admin-request","admin");
    db.prepare(`
      INSERT INTO employees(id,employee_code,full_name,email,designation,joined_on,daily_wage_paise,status,created_at,updated_at,branch_id)
      VALUES('request-employee','KW-9202','Request Employee','request@example.test','Staff','2026-01-01',100000,'active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'branch-1')
    `).run();
    db.prepare(`
      INSERT INTO attendance_days(id,employee_id,branch_id,work_date,state,check_in_at,
        check_in_latitude,check_in_longitude,check_in_accuracy,check_in_distance_meters,
        check_in_method,created_at,updated_at)
      VALUES('request-day','request-employee','branch-1','2026-12-27','present','2026-12-27T09:00:00.000Z',
        16.54,81.52,8,10,'face',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
    `).run();
    db.prepare(`
      INSERT INTO employee_workflow_requests(id,employee_id,branch_id,request_type,work_date,payload_json,reason,status,submitted_at,updated_at)
      VALUES('request-1','request-employee','branch-1','attendance_correction','2026-12-27','{}','Employee submitted a correction reason','pending',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
    `).run();
    const reason="Employee request approved after checking the signed register.";
    const updated=db.prepare(APPROVED_REQUEST_ATTENDANCE_CORRECTION_UPDATE_SQL).run(
      "2026-12-27T09:00:00.000Z","2026-12-27T18:00:00.000Z","present",
      "2026-12-27T18:00:00.000Z","2026-12-27T18:00:00.000Z","2026-12-27T18:00:00.000Z",
      "2026-12-27T18:00:00.000Z","2026-12-27T18:00:00.000Z","2026-12-27T18:00:00.000Z",
      "2026-12-27T18:00:00.000Z",
      reason,"2026-12-27T19:00:00.000Z","request-day","request-employee","branch-1","request-1"
    );
    assert.equal(updated.changes,1);
    const row=db.prepare("SELECT check_out_at,check_out_method,check_out_manual_reason,check_out_latitude FROM attendance_days WHERE id='request-day'").get();
    assert.equal(row?.check_out_at,"2026-12-27T18:00:00.000Z");
    assert.equal(row?.check_out_method,"manual");
    assert.equal(row?.check_out_latitude,null);
    assert.equal(row?.check_out_manual_reason,reason);
  } finally { db.close(); }
});
