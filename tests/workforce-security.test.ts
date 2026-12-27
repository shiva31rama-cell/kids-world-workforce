import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ApiError, amountToPaise, branchForWorkDate, canAccessEmployeeFile, countBranchHolidaysForEmployee, hasConfiguredWorkplaceLocation, localDateTimeToIso, evaluateGeofence, errorResponse, canViewBranchAttendanceRoster, readJson } from "../server/utils/workforce.ts";
import { decryptFaceDescriptor, encryptFaceDescriptor, faceDescriptorSimilarity, FACE_DESCRIPTOR_LENGTH } from "../server/utils/face.ts";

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

test("Employee holiday days count only dates assigned to that employee in the selected branch", () => {
  const assignedToBranch = ["2026-12-01", "2026-12-02", "2026-12-07", "2026-12-08"];
  const branchWorkingDays = ["2026-12-01", "2026-12-07"];
  assert.equal(countBranchHolidaysForEmployee(assignedToBranch, branchWorkingDays), 2);
  assert.equal(countBranchHolidaysForEmployee([], branchWorkingDays), 0);
  assert.equal(countBranchHolidaysForEmployee(assignedToBranch, assignedToBranch), 0);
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


test("JSON request bodies are capped even when Content-Length is missing", async () => {
  const request = new Request("https://example.test/api/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload: "x".repeat(101_000) }),
  });
  await assert.rejects(readJson(request), (error: unknown) => error instanceof ApiError && error.status === 413);
});

test("JSON request parser rejects malformed JSON", async () => {
  const request = new Request("https://example.test/api/test", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{",
  });
  await assert.rejects(readJson(request), (error: unknown) => error instanceof ApiError && error.status === 400);
});

test("Local business timestamps convert to ISO using Asia/Kolkata", () => {
  assert.equal(localDateTimeToIso("2026-12-23", "09:00", "Asia/Kolkata"), "2026-12-23T03:30:00.000Z");
  assert.equal(localDateTimeToIso("2026-12-23", "18:45", "Asia/Kolkata"), "2026-12-23T13:15:00.000Z");
});

test("Local timestamp conversion rejects impossible dates and clock times", () => {
  assert.throws(() => localDateTimeToIso("2026-02-30", "09:00"), /valid work date/);
  assert.throws(() => localDateTimeToIso("2026-12-23", "25:00"), /valid work date/);
});


test("Geofence accepts only points whose full accuracy circle is inside the radius", () => {
  assert.deepEqual(evaluateGeofence(40, 10, 100, 35), { allowed: true });
  assert.deepEqual(evaluateGeofence(70, 30, 100, 35), { allowed: true });
  assert.deepEqual(evaluateGeofence(90, 20, 100, 35), { allowed: false, reason: "uncertain" });
  assert.deepEqual(evaluateGeofence(150, 20, 100, 35), { allowed: false, reason: "outside" });
  assert.deepEqual(evaluateGeofence(40, 40, 100, 35), { allowed: false, reason: "poor_accuracy" });
});

test("Geofence rejects invalid or nonsensical measurements", () => {
  assert.deepEqual(evaluateGeofence(Number.NaN, 10, 100, 35), { allowed: false, reason: "invalid" });
  assert.deepEqual(evaluateGeofence(10, 0, 100, 35), { allowed: false, reason: "invalid" });
});


test("Encrypted face descriptors round-trip without changing their model-space values", async () => {
  const secret = Buffer.alloc(32, 7).toString("base64");
  const descriptor = Array.from({ length: FACE_DESCRIPTOR_LENGTH }, (_, index) => index === 0 ? 0.25 : 0);
  const encrypted = await encryptFaceDescriptor(descriptor, secret);
  assert.notEqual(encrypted.descriptorCiphertext, JSON.stringify(descriptor));
  assert.notEqual(encrypted.descriptorIv, "");
  assert.deepEqual(await decryptFaceDescriptor(encrypted.descriptorCiphertext, encrypted.descriptorIv, secret), descriptor);
});

test("AES-GCM face descriptors reject a wrong encryption key", async () => {
  const secret = Buffer.alloc(32, 7).toString("base64");
  const wrongSecret = Buffer.alloc(32, 8).toString("base64");
  const encrypted = await encryptFaceDescriptor(new Array(FACE_DESCRIPTOR_LENGTH).fill(0), secret);
  await assert.rejects(decryptFaceDescriptor(encrypted.descriptorCiphertext, encrypted.descriptorIv, wrongSecret));
});

test("Face descriptor similarity is deterministic but remains only a bounded matching signal", () => {
  const same = new Array(FACE_DESCRIPTOR_LENGTH).fill(0);
  const different = new Array(FACE_DESCRIPTOR_LENGTH).fill(1);
  assert.equal(faceDescriptorSimilarity(same, same), 1);
  assert.equal(faceDescriptorSimilarity(same, different), 0);
  const partial = faceDescriptorSimilarity(same, Array.from({length:FACE_DESCRIPTOR_LENGTH},(_,index)=>index===0?0.01:0));
  assert.ok(partial >= 0 && partial <= 1);
});


test("Version 2 face descriptors are cryptographically bound to employee, model and view", async () => {
  const secret = Buffer.alloc(32, 9).toString("base64");
  const descriptor = Array.from({ length: FACE_DESCRIPTOR_LENGTH }, (_, index) => index === 3 ? 0.125 : 0);
  const context = { employeeId: "employee-17", modelVersion: "human-3.3.6-faceres-720-v1", viewType: "left" as const };
  const encrypted = await encryptFaceDescriptor(descriptor, secret, context);
  assert.equal(encrypted.encryptionVersion, 2);
  assert.deepEqual(await decryptFaceDescriptor(encrypted.descriptorCiphertext, encrypted.descriptorIv, secret, context, 2), descriptor);
  await assert.rejects(decryptFaceDescriptor(encrypted.descriptorCiphertext, encrypted.descriptorIv, secret, { ...context, employeeId: "employee-18" }, 2));
  await assert.rejects(decryptFaceDescriptor(encrypted.descriptorCiphertext, encrypted.descriptorIv, secret, { ...context, viewType: "right" }, 2));
  await assert.rejects(decryptFaceDescriptor(encrypted.descriptorCiphertext, encrypted.descriptorIv, secret, { ...context, modelVersion: "another-model" }, 2));
});

test("Version 1 legacy face descriptors remain decryptable during gradual migration", async () => {
  const secret = Buffer.alloc(32, 10).toString("base64");
  const descriptor = new Array(FACE_DESCRIPTOR_LENGTH).fill(0.015);
  const legacy = await encryptFaceDescriptor(descriptor, secret);
  assert.equal(legacy.encryptionVersion, 1);
  assert.deepEqual(await decryptFaceDescriptor(legacy.descriptorCiphertext, legacy.descriptorIv, secret, undefined, 1), descriptor);
});

test("Concurrent first-owner bootstrap inserts exactly one administrator", async () => {
  let adminExists = false;
  const db = {
    prepare(sql: string) {
      assert.ok(sql.includes("INSERT INTO users") && sql.includes("SELECT") && sql.includes("WHERE NOT EXISTS"));
      return {
        bind(..._values: unknown[]) {
          return {
            async run() {
              // Model SQLite's serialized atomic write statement.
              if (adminExists) return { meta: { changes: 0 } };
              adminExists = true;
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
  const { insertInitialAdmin } = await import("../server/utils/workforce.ts");
  const results = await Promise.all([
    insertInitialAdmin(db, "owner-a", "a@example.test", "Owner A", "hash-a", "2026-12-23T00:00:00.000Z"),
    insertInitialAdmin(db, "owner-b", "b@example.test", "Owner B", "hash-b", "2026-12-23T00:00:00.000Z"),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(results.filter((created) => !created).length, 1);
});


test("GPS timeout and temporary unavailability do not terminate a location search", async () => {
  const { isFatalLocationError, locationErrorMessage } = await import("../src/lib/location.ts");
  assert.equal(isFatalLocationError(1), true);
  assert.equal(isFatalLocationError(2), false);
  assert.equal(isFatalLocationError(3), false);
  assert.match(locationErrorMessage(3), /timeout/i);
  assert.match(locationErrorMessage(2), /temporarily unavailable/i);
});


test("GPS capture recovers after transient timeout and continues watching for a better fix", async () => {
  const { captureBestLocation } = await import("../src/lib/location.ts");
  const originalDescriptor = Object.getOwnPropertyDescriptor(navigator, "geolocation");
  let cleared = false;
  const geolocation = {
    watchPosition(
      success: PositionCallback,
      error: PositionErrorCallback,
    ) {
      setTimeout(() => error({ code: 3, message: "temporary timeout" } as GeolocationPositionError), 2);
      setTimeout(() => success({
        coords: {
          latitude: 16.5449, longitude: 81.5212, accuracy: 8,
          altitude: null, altitudeAccuracy: null, heading: null, speed: null,
        },
        timestamp: Date.now(),
      } as GeolocationPosition), 20);
      return 42;
    },
    clearWatch(id: number) {
      assert.equal(id, 42);
      cleared = true;
    },
  };
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: geolocation });
  try {
    const fix = await captureBestLocation(250, 10);
    assert.equal(fix.latitude, 16.5449);
    assert.equal(fix.longitude, 81.5212);
    assert.equal(fix.accuracy, 8);
    assert.equal(cleared, true);
  } finally {
    if (originalDescriptor) Object.defineProperty(navigator, "geolocation", originalDescriptor);
    else Reflect.deleteProperty(navigator, "geolocation");
  }
});

test("GPS attendance capture rejects a fix that is worse than the branch accuracy limit", async () => {
  const { captureLocation } = await import("../src/lib/location.ts");
  const originalDescriptor = Object.getOwnPropertyDescriptor(navigator, "geolocation");
  const geolocation = {
    watchPosition(success: PositionCallback) {
      setTimeout(() => success({
        coords: {
          latitude: 16.5449, longitude: 81.5212, accuracy: 60,
          altitude: null, altitudeAccuracy: null, heading: null, speed: null,
        },
        timestamp: Date.now(),
      } as GeolocationPosition), 5);
      return 43;
    },
    clearWatch() {},
  };
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: geolocation });
  try {
    await assert.rejects(captureLocation(35, undefined, 60), /accuracy is currently about ±60 m/i);
  } finally {
    if (originalDescriptor) Object.defineProperty(navigator, "geolocation", originalDescriptor);
    else Reflect.deleteProperty(navigator, "geolocation");
  }
});


test("GPS permission denial stops the shared monitor and clears its watch", async () => {
  const { startLocationMonitor } = await import("../src/lib/location.ts");
  const originalDescriptor = Object.getOwnPropertyDescriptor(navigator, "geolocation");
  let errorCallback: PositionErrorCallback | undefined;
  let clearCount = 0;
  const geolocation = {
    watchPosition(_success: PositionCallback, error: PositionErrorCallback) {
      errorCallback = error;
      return 44;
    },
    clearWatch(id: number) {
      assert.equal(id, 44);
      clearCount += 1;
    },
  };
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: geolocation });
  try {
    const monitor = startLocationMonitor();
    const pending = monitor.getFix(35, 500);
    assert.ok(errorCallback);
    errorCallback!({ code: 1, message: "permission denied" } as GeolocationPositionError);
    await assert.rejects(pending, /permission was denied/i);
    assert.equal(clearCount, 1);
    await assert.rejects(monitor.getFix(35, 500), /monitor is stopped/i);
    monitor.stop();
    assert.equal(clearCount, 1);
  } finally {
    if (originalDescriptor) Object.defineProperty(navigator, "geolocation", originalDescriptor);
    else Reflect.deleteProperty(navigator, "geolocation");
  }
});


test("Rupee amounts convert to exact integer paise without floating-point drift", () => {
  assert.equal(amountToPaise("1"), 100);
  assert.equal(amountToPaise("1.2"), 120);
  assert.equal(amountToPaise("2500.75"), 250075);
  assert.equal(amountToPaise(9999999.99), 999999999);
});

test("Rupee amount parser rejects zero, excess decimals, malformed and over-limit values", () => {
  for (const value of ["0", "0.00", "-1", "1.999", "1e3", "01.00", "10000000.01", "NaN", ""]) {
    assert.throws(() => amountToPaise(value), ApiError, `Expected ${value} to be rejected`);
  }
  assert.throws(() => amountToPaise("2.00", 100), /within the allowed limit/);
});

test("Branch attendance operators may view profile photos only in their own branch", () => {
  assert.equal(canAccessEmployeeFile("employee", "operator-1", "employee-2", "branch-1", "branch-1", true, "profile"), true);
  assert.equal(canAccessEmployeeFile("employee", "operator-1", "employee-2", "branch-1", "branch-1", true, "employee-document"), false);
  assert.equal(canAccessEmployeeFile("employee", "operator-1", "employee-2", "branch-1", "branch-1", true, "face-sample"), false);
  assert.equal(canAccessEmployeeFile("employee", "operator-1", "employee-3", "branch-2", "branch-1", true, "profile"), false);
  assert.equal(canAccessEmployeeFile("employee", "operator-1", "employee-2", "branch-1", "branch-1", false, "profile"), false);
});


test("Cloudflare resource-limit failures return a recoverable 503 without leaking internals", async () => {
  const response = errorResponse(new Error("script exceeded CPU time limit"));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("Retry-After"), "30");
  const body = await response.json() as { error: string };
  assert.match(body.error, /Refresh the register before retrying/);
  assert.doesNotMatch(body.error, /CPU time limit/);
});

test("unexpected API failures tell operators to verify the register before retrying", async () => {
  const response = errorResponse(new Error("internal database binding detail"));
  assert.equal(response.status, 500);
  const body = await response.json() as { error: string };
  assert.match(body.error, /Check whether the record was saved before repeating/);
  assert.doesNotMatch(body.error, /database binding detail/);
});

test("only Admin or an explicitly requesting branch operator can load the branch roster", () => {
  assert.equal(canViewBranchAttendanceRoster("admin", false, false), true);
  assert.equal(canViewBranchAttendanceRoster("employee", true, true), true);
  assert.equal(canViewBranchAttendanceRoster("employee", false, true), false);
  assert.equal(canViewBranchAttendanceRoster("employee", true, false), false);
});


test("employee self-punch routes remain explicitly blocked and have no legacy writer", () => {
  const routeSource = readFileSync(
    new URL("../server/routes/api/[...path].ts", import.meta.url),
    "utf8",
  );
  assert.match(
    routeSource,
    /if\(method==="POST"&&\(path==="attendance\/check-in"\|\|path==="attendance\/check-out"\)\)\s*\{\s*throw new ApiError\(403,/,
  );
  assert.doesNotMatch(routeSource, /markAttendance\(/);
});
