# Kids World Workforce — 180-minute production go-live window

**Purpose:** a controlled, same-day production decision for the two-branch attendance system.  
**Rule:** a failed gate means NO-GO. Do not skip backups, migration rehearsal, device testing or owner sign-off to meet a clock deadline.

## Before starting the 180-minute window

Have the owner/Cloudflare account holder, the authorized Admin, the attendance operator and one test employee available.

**Current repository configuration limitation:** `wrangler.jsonc` currently defines only the production Worker/D1/R2 bindings; it does not yet define a staging environment or staging resource IDs. The staging rehearsal cannot begin until the account holder creates isolated resources and adds a staging environment block with its own Worker name, D1 database ID, R2 bucket and secret binding. Never point staging at the production database or bucket.

Create separate staging resources using the owner's authenticated Cloudflare session, for example:

```powershell
pnpm exec wrangler d1 create kids-world-workforce-staging
pnpm exec wrangler r2 bucket create kids-world-workforce-staging-media
```

Use the generated D1 ID in the `env.staging.d1_databases` binding in `wrangler.jsonc`; set the staging R2 bucket and a distinct Worker name in the same environment. Then configure the staging face-encryption secret securely (using the exact key already backed up). Do not commit the key or any generated database export.

The repository does not create these Cloudflare resources automatically. If the account holder cannot create/configure them during the release window, stop at staging setup and do not run a remote migration against production.

Do not place credentials, OTPs, face images, government identity documents, raw D1 exports or the face-encryption key in GitHub, source files, chat or screenshots. Local backups should be stored under the ignored `.private-backups/` directory and copied to an approved secure backup location.

## 0–25 minutes — release identity and data backup

- [ ] Confirm the reviewed code commit and the successful GitHub Actions run for that exact commit.
- [ ] Confirm the deployment target is the reviewed `release/kids-world-workforce` branch. The feature branch is not deployable.
- [ ] In Cloudflare, identify the exact production Worker, D1 database, R2 bucket and custom domain. Compare these with `wrangler.jsonc`; do not infer by display name alone.
- [ ] Export/snapshot the complete production D1 database. Wrangler export command for this repository's current production database name:

```powershell
New-Item -ItemType Directory -Force .private-backups
pnpm exec wrangler d1 export kids-world-workforce --remote --output=.private-backups/kids-world-workforce-production.sql
```

Verify that the file exists, is non-empty and can be imported into the separate staging database. Never commit this file.
- [ ] Back up every required private R2 object, preserving object keys and custom metadata.
- [ ] Back up the current `FACE_TEMPLATE_ENCRYPTION_KEY` in the owner's approved secret manager. Do not rotate it during this release.
- [ ] Verify that the D1 export, R2 backup and encryption-key backup are readable and stored separately from the live resources.

**STOP** if a complete backup cannot be produced or the key is missing. Never use `wrangler d1 reset`, drop/recreate the live database, or delete migration history.

## 25–65 minutes — restore and migration rehearsal

After the staging bindings have been added, run `pnpm exec wrangler d1 migrations list kids-world-workforce-staging --remote --env staging` to inspect pending migrations. Apply them only to the staging DB using `pnpm exec wrangler d1 migrations apply kids-world-workforce-staging --remote --env staging`. The current `pnpm db:migrate:remote` script is production-only and branch-guarded; do not use it for the staging DB.

- [ ] Restore the D1 backup into a separate staging database.
- [ ] Restore the R2 backup into a separate private staging bucket with the same object keys/metadata.
- [ ] Configure the staging Worker with the staging D1/R2 bindings and the backed-up face key, using secure Cloudflare secret storage.
- [ ] Inspect staging migration history and list pending migrations.
- [ ] Apply only the outstanding migrations through `0016` to staging, in order.
- [ ] Verify the migration history, expected columns/indexes and row counts.
- [ ] Decrypt at least one pre-existing version-1 face descriptor and one version-2 descriptor using the unchanged key.
- [ ] Verify employee profiles, private photos/documents, old attendance rows and monthly reports after restore.
- [ ] Simulate an R2 delete failure and confirm the D1 cleanup outbox remains pending and retryable.

**STOP** if migration history differs unexpectedly, historical records disappear, private files are missing, or face descriptors cannot be decrypted.

## 65–90 minutes — branch and permission validation

For each physical branch separately:

- [ ] Confirm the branch identity and the correct active employee assignment list.
- [ ] Capture the actual shop/entrance pin from the physical premises on an HTTPS-enabled phone.
- [ ] Confirm latitude/longitude are saved in that branch's settings; never copy branch 1 coordinates to branch 2.
- [ ] Confirm radius and maximum accuracy limits with the owner. Start with documented values and adjust only after measured entrance tests.
- [ ] Test a known inside point, known outside point, and boundary/uncertain point.
- [ ] Confirm one Admin can switch branches and only the branch-authorized operator can use that branch's scanner.
- [ ] Confirm operator profile-photo access is branch-scoped and documents/face enrollment files are not exposed to operators.
- [ ] Confirm an ordinary employee cannot access the branch-wide roster or manual attendance endpoint.

**STOP** if coordinates, employee assignments, operator grants or branch data isolation are wrong.

## 90–130 minutes — real-device attendance pilot

Use one consenting test employee per branch and a written paper register beside the app.

- [ ] Test on the exact Android device and browser that the operator will use.
- [ ] Confirm HTTPS, camera and location permissions; try front/rear cameras and camera switching.
- [ ] Enrol/verify the test employee's front, left and right references.
- [ ] Perform a known-person single scan: confirm the match details and suggested event with the operator, then explicitly confirm it.
- [ ] Verify the saved attendance receipt, event ID, timestamp, GPS accuracy, branch and audit actor.
- [ ] Attempt the same challenge again after a lost response; verify the original event is returned and no second punch is created.
- [ ] Complete a check-out and verify it is the correct opposite event.
- [ ] Test unknown person, ambiguous match, low light, glasses, face angle, denied camera, denied GPS, poor GPS accuracy, outside geofence and boundary uncertainty.
- [ ] Interrupt network during a test confirmation. Refresh/check the register before retrying; do not assume the write failed.
- [ ] Test camera/GPS failure with the manual fallback: current business date only, correct employee, actual time, mandatory reason, operator actor, Manual · no GPS. Confirm no fake GPS values are written.
- [ ] Confirm the employee's personal portal stays self-only and the operator's branch roster requires an active branch grant.

**STOP** if an attendance event is duplicated, the receipt is inconsistent, branch permissions leak, an invalid location is accepted, or the event's source is mislabelled.

## 130–155 minutes — reports, Free-tier performance and operations

- [ ] Reconcile the test employee's day, late status, holiday/leave treatment and monthly wage estimate against a manual calculation.
- [ ] Verify approved salary advance is not counted as paid until the actual payment date is recorded.
- [ ] Inspect Workers request count, CPU time and errors during the pilot. A passing local build does not prove compliance with the Free Worker CPU limit.
- [ ] Inspect D1 rows read/written and query latency.
- [ ] Inspect R2 storage and Class A/Class B operations.
- [ ] Record camera load, face inference, GPS acquisition, Worker match, attendance write and receipt-readback timings separately.
- [ ] Confirm the app shows recoverable messages for request timeouts and uncertain write outcomes.
- [ ] Confirm manual Refresh works and the dashboard does not poll rapidly in background tabs.

**STOP** if the intended workforce causes Worker CPU-limit errors, unacceptable delays, D1/R2 quota pressure, or repeated manual fallback caused by a broken scanner.

## 155–180 minutes — owner sign-off and controlled release decision

- [ ] The owner approves attendance rules, wage calculation policy and branch pins.
- [ ] The owner approves the employee privacy notice, informed face-matching consent/notice, access rules, retention periods, withdrawal and deletion process.
- [ ] The owner accepts that browser face/GPS checks are not certified anti-spoofing or tamper-proof presence verification.
- [ ] The owner accepts the Free-plan availability/quota risk and keeps a signed manual register and outage contact procedure.
- [ ] The owner confirms the current wage module is an estimate/attendance-linked report, not a statutory Indian payroll engine.
- [ ] Record the tested commit, CI run IDs, migration history, backup identifiers, device/browser, GPS pins, test employee IDs (test data only), latency metrics, exceptions and sign-off.
- [ ] Only after every previous gate passes: approve the reviewed release PR, deploy the exact release commit, apply verified outstanding production migrations according to the approved maintenance sequence, and run one production smoke test before opening attendance to all staff.

## Release decision record

| Item | Value |
|---|---|
| Tested release commit | |
| CI run(s) | |
| Production D1 backup identifier | |
| Production R2 backup identifier | |
| Key backup location (do not record the key) | |
| Staging restore verified by | |
| Migration history verified by | |
| Branch 1 pin verified by | |
| Branch 2 pin verified by | |
| Android device/browser | |
| Check-in/out receipt verified | |
| Duplicate/retry test passed | |
| Manual fallback test passed | |
| Face false-accept/false-reject pilot result | |
| Free-tier Worker CPU/usage observed | |
| Privacy/retention approved by | |
| Business owner go/no-go | |

## Non-negotiable no-go conditions

Do not launch if backups are incomplete, the encryption key cannot decrypt existing templates, migration rehearsal alters historical records, the branch pins/roles are unverified, attendance writes cannot be read back, duplicates occur, device testing is incomplete, face accuracy is not accepted by the owner, or privacy/retention policy is not approved.

The 180-minute window is a schedule for gathering evidence, not a guarantee that the application can be certified for production within that period.
