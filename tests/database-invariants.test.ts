import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

function migratedDatabase(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const migrationDirectory = new URL("../migrations/", import.meta.url);
  const migrations = readdirSync(migrationDirectory)
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  assert.equal(migrations.length, 14, "The complete migration chain through 0014 must be present.");
  for (const migration of migrations) {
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
