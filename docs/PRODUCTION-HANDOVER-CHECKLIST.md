# Production handover and acceptance checklist

**Current disposition: NOT YET APPROVED FOR LIVE ATTENDANCE.** Repository CI passing is necessary, not sufficient. Production D1/R2 data, real devices, geofence pins, face accuracy and privacy operations must be verified before replacing the current attendance register.

## 1. Release identity and code

- Release from the reviewed `release/kids-world-workforce` branch only. Do not deploy an arbitrary feature branch or a detached working tree.
- Confirm the deployed build fingerprint is the release commit on both the Admin computer and the attendance phone.
- Confirm the GitHub Actions run for that exact commit has succeeded: local D1 migrations, TypeScript, unit tests, production build and lint.
- Do not merge or deploy while an unrelated branch contains unreviewed database/schema changes.

## 2. Back up the complete data set first

Back up all three pieces together, not D1 alone:

1. Cloudflare D1 database export/snapshot.
2. All required private R2 objects (profile images, enrollment reference images, supporting documents and request evidence), preserving object keys and metadata.
3. The current `FACE_TEMPLATE_ENCRYPTION_KEY` in the organisation's approved secret manager.

Store backups separately from the live Cloudflare account where practical. Restrict access. Run a restore drill in a separate staging environment and confirm that employees, attendance history, private media and face decryption still work. Losing the encryption key makes the stored descriptors unreadable; do not rotate or replace it without a planned migration and verified backup.

## 3. Secrets and Cloudflare bindings

Verify the Worker has the `DB` D1 binding and `MEDIA` R2 binding configured for the intended production resources. The current `wrangler.jsonc` contains production bindings only; create separate staging D1/R2 resources and an `env.staging` configuration before attempting a restore rehearsal. Do not reuse production IDs or bucket names for staging.

- `FACE_TEMPLATE_ENCRYPTION_KEY`: base64 encoding of exactly 32 random bytes. Keep it secret and backed up.
- `BOOTSTRAP_SECRET`: use only for first-owner provisioning; remove it after the owner account has been created.
- Do not store secrets in GitHub source, issue comments, screenshots, chat or the app's client bundle. Cloudflare Worker secrets cannot replace an offline key backup; the owner must already possess the original `FACE_TEMPLATE_ENCRYPTION_KEY` in an approved secret manager. If the original value is lost, do not rotate it casually because existing face descriptors will no longer decrypt.
- Confirm R2 is private. Public object listing or public access to employee photographs/documents is not acceptable.

## 4. Database rollout

After a verified backup, review the pending migration list and apply outstanding migrations in sequence:

```powershell
pnpm install --frozen-lockfile
pnpm db:migrate:remote
```

The migration history is additive through `0016_manual_attendance_fallback.sql` on `feature/production-hardening`. The package script `pnpm db:migrate:remote` is branch-guarded and runs only from `release/kids-world-workforce`; use `pnpm db:migrate:local` for local development. The guard does not replace backup, staging rehearsal or explicit approval. Do not use D1 reset/recreate commands, delete the migration history or apply migrations against an unverified database binding. Migrations `0011`–`0013` add employee workflow requests, context-bound face-descriptor encryption metadata and salary-advance approvals. Migration `0014` adds a retryable private-media cleanup outbox and append-only activity-deletion ledger. Migration `0015` binds one-use face confirmation to a unique attendance-event idempotency key. Migration `0016` rebuilds attendance days to support audited manual check-in/out without invented GPS coordinates. Historical rows are labelled Face only when the corresponding attendance event explicitly records `method: face-match` and the required GPS fields exist; ambiguous older rows remain Legacy, even when they contain GPS coordinates. Existing encryption-version-1 descriptors remain readable; newly enrolled descriptors use version 2.

After migration, verify the D1 migration history and the expected tables/columns before deploying the Worker. The repository CI applies migrations only to its isolated local test database; it has not changed the production database.

## 5. Branch configuration and data assignment

- Confirm Branch 1 and Branch 2 represent the correct physical workplaces.
- Review all employees awaiting branch assignment. The app intentionally does not guess which branch owns historical employee records.
- Configure each branch's actual latitude/longitude from its premises. Do not copy Branch 1 coordinates into Branch 2.
- Confirm the radius and maximum accuracy for each branch at the actual entrance/workplace. Current defaults are 100 m radius and 35 m maximum GPS uncertainty; they are starting values, not a promise of GPS precision.
- Test a known point inside the geofence, a known point outside it and a point near the boundary. A fix whose accuracy circle overlaps the boundary must be rejected for retry rather than silently accepted.
- Remote devices must access the app through HTTPS. A browser permission set to Allow does not configure the saved workplace pin, and ordinary HTTP LAN IP addresses are not a secure context for geolocation.

## 6. Roles, employee onboarding and request workflow

Verify with test accounts before importing live employees:

- Admin can switch branches; employee and operator users are fixed to their server-assigned branch.
- Staff Attendance access is restricted to the authorised operator for that branch; Admin can operate attendance.
- Employee can see only their own profile, attendance, reports and requests.
- Employee can submit leave/absence requests, attendance-time correction requests, phone/address profile requests, general workplace requests and salary advance requests. Advance approval must record the actual payment date in payroll.
- Only an Admin in the affected branch can approve/reject a request. Test rejection notes, cancellation, stale profile changes, duplicate approval, actual advance payment date, and branch-transfer edge cases.
- Admin approvals produce an audit history; an employee request never changes attendance or profile data before approval.
- Employee profile data and uploaded evidence are private and accessible only to authorised branch-scoped users.

## 7. Face enrollment and attendance pilot

- Confirm the privacy notice, appropriate employee consent/notice, retention schedule, deletion procedure and contact for employee questions have been reviewed and approved.
- Enrol front, left and right reference views under the current model version. Do not treat an uploaded reference image as a live attendance frame.
- Verify the Worker can decrypt each enrolled descriptor using the configured key. Migration 0012 binds new descriptors to employee ID, model version and face view; version 1 legacy templates remain supported.
- Test known employees, unknown people, similar-looking employees, inactive/trashed employees, incomplete enrollment, duplicate scans and completed check-in/check-out days.
- Test print, screen replay and recorded-video presentations on actual devices. The browser two-blink check and MiniFASNet-V2 shadow diagnostic are not certified or tamper-proof presentation-attack detection.
- Keep the operator's visual confirmation enabled. Continuous auto-punch remains paused until an independent, consented pilot measures false-match and false-non-match rates on the actual workforce/devices.
- Do not rely on face match or GPS as the sole evidence for payroll, discipline or access decisions.

## 8. Reports, wages and audit

- Verify scheduled workdays, branch holidays, approved leave, approved excused absence, late status and attendance denominator with the owner.
- Reconcile a sample of monthly reports against manual calculations.
- Verify the daily wage, effective-date history, late deduction, advances, overtime and manual adjustments against the business's approved rules.
- This module records and reports workforce wage figures; it is not a statutory Indian payroll, tax, provident-fund, ESI or payslip compliance engine.
- Test employee Trash, restore and permanent deletion only against a backed-up staging copy. Verify linked R2 media cleanup and the retained deletion audit.
- Simulate R2 deletion failure after the D1 employee purge and confirm the cleanup outbox remains retryable. Verify an employee with more than 200 media objects is rejected before database mutation.
- Verify activity-log restore/permanent-delete behavior and confirm that recent-activity export is not being mistaken for a database backup.

## 9. Devices, network and recovery

- Test the exact Android phones and supported browsers used by the operator; include front/rear camera switching, focus, low light, glasses, slow network, denied camera/GPS permission and location timeout.
- Keep the web scanner page visible during use. Browser web pages cannot provide reliable background camera/GPS scanning when hidden or closed; a native Android foreground-service app would be a separate project.
- Simulate a network interruption during confirmation. The operator must check the attendance register/receipt before retrying; never assume a timed-out request failed to save.
- Restore the backed-up D1, R2 objects and encryption key to staging. Verify profile/document access, face-template decryption and historical reports after restore.
- Document who is on call for Cloudflare account, deployment, backup and incident response.

## 10. Same-day go-live window

Use `docs/GO-LIVE-WINDOW.md` to run a 180-minute staged release rehearsal. If the backup, restore, physical branch, device, biometric or owner-acceptance gates cannot be completed inside the window, **do not replace the existing attendance register today**. Keep the app in staging/pilot until those gates pass. A deadline does not justify skipping a backup or applying migrations to an unverified database.

## 10. Release decision

Production handover is approved only when:
- the release commit CI is green;
- the correct production backups and restore drill are verified;
- all pending D1 migrations are applied to the intended database;
- both branches, employee assignments and GPS pins are checked on-site;
- authentication, branch isolation, request workflows, attendance and reports pass acceptance tests;
- biometric accuracy and presentation-attack limitations are accepted by the business after a controlled pilot;
- privacy, retention, consent and deletion policies are approved; and
- the business signs off on the remaining limitations.

A green build is a code-quality signal. It is not proof that this system is ready to replace a live attendance register.
