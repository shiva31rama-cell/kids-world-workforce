# Implementation Status

This file describes the current source in `feature/multi-cycle-attendance-operator-security` and its base branch. A source feature is not considered production-verified until its API, database, browser and physical-device tests pass.

## Implemented in source

| Area | Current implementation |
|---|---|
| Accounts | Admin, employee and one standalone attendance-operator account; operator identity maps to an existing `users` row to preserve session/audit foreign keys |
| Employee registration | Full name, optional personal email, phone, designation, joining date, fixed daily rate, branch-coded login ID and random/assigned initial password, profile photo, face consent and optional supporting document |
| Employee login ID | Automatically generated `KW-B1-###` or `KW-B2-###`; employees sign in with this ID, not a personal email. Migration 0015 re-numbers branch-assigned existing employees and stores the value in `users.login_id`. |
| Authentication | Separate Admin / Attendance Operator / Employee portals; login ID and password checked server-side before session issuance; HTTP-only sessions, PBKDF2-SHA-256, forced temporary-password change; mandatory TOTP authenticator enrollment for Admin and Operator using encrypted AES-GCM secrets |
| Profile images/documents | Private R2 upload/read routes with type/signature and size validation |
| Face enrolment | Admin enrolls the front profile photo plus 2–4 additional left/right/other views. Each image is quality-checked in the browser; the additional reference images are uploaded to private R2, while the front and each view descriptor are encrypted separately with AES-GCM in D1. Consent is recorded. Attendance requires a complete front/left/right set. |
| Face attendance | Front/rear camera selection, Human 3.3.6 model warmup, 720px preprocessing, face framing/size/brightness/blur checks, two blinks, two Human liveness signals and multi-view descriptor matching. MiniFASNet-V2 is a pinned shadow-only diagnostic; it never gates identity or attendance. The current scanner UI permits single-scan operation only: the server returns a short-lived one-use challenge and the operator must review the employee name/photo and explicitly confirm. Continuous auto-punch is disabled until a real-device biometric pilot calibrates false-accept/false-reject rates. A database receipt is read back after saving. |
| Location | Single scans collect a fresh high-accuracy browser GPS fix. The Worker checks its timestamp, configured accuracy and uncertainty-aware Haversine geofence. Continuous-session GPS monitor remains in source but the UI is locked. Missing/poor GPS prevents attendance. |
| Attendance | Branch-configured alternating check-in/check-out cycles per employee and Asia/Kolkata business date (independent 1–20 check-in and check-out caps per branch, default 3/3); each cycle records operator and GPS metadata, while `attendance_days` remains a first-in/latest-out daily summary for existing payroll and day-level attendance calculations. Existing one-pair rows are backfilled as cycle 1 by migration 0014. The scanner reads back the saved cycle/event and Admin audit receipt. |
| QR/self-punch | Retired; employee self-punch returns 403, QR endpoints return 410, QR badge UI removed |
| Employee portal | Own profile, attendance, requests and monthly report |
| Requests | Leave/absence, attendance-time corrections, phone/address changes, general workplace support and salary advance requests. Advance requests are branch-scoped, amount-validated, pending/approved/rejected/cancelled, and create an employee_advances payroll entry only after Admin approval with the actual payment date. |
| Holidays | Weekly off days and special holidays |
| Reports | Daily status and monthly employee-level summaries; rate excludes approved leave and approved excused absence |
| Trash | Soft-delete/restore employees and holidays; guarded permanent purge of trashed records; activity-log trash, restore and guarded permanent deletion. Employee purge removes linked private R2 media and dependent attendance/face/request records while retaining a minimal deletion audit. Verify with a restore test before production. |
| Attendance cleanup | Admin-only, date-range preview and deletion of D1 attendance rows/events for completed dates; separate deletion audit log |
| Activity | Branch-scoped audit list, recent export, trash/restore and guarded permanent deletion. Export is not a full database backup. |

## Important limitations

- Browser-side liveness signals are not a security boundary. A modified client or direct API caller with an authorized Admin session may bypass them.
- The face model's matching thresholds and image-quality heuristics have not been calibrated on a representative employee/device population. The descriptor space remains `human-3.3.6-faceres-720-v1`; front, left and right descriptors remain 1024 values and are stored separately. The server scores the mean of the two strongest distinct-view similarities, but the threshold and top-candidate margin remain provisional.
- The library's liveness/anti-spoof models are not certified presentation-attack detection. Pre-warming and caching improve responsiveness only; they do not strengthen the security level of those models.
- The continuous-mode source is an in-memory browser queue, not a durable Cloudflare Queue, and its UI is disabled. The current single-scan flow confirms each attendance event synchronously; page close/network failure still requires the operator to check the register before retrying. There is no guaranteed background processing.
- A normal browser page cannot continue camera capture/GPS while the user switches to another application or backgrounds/closes the browser. The screen wake lock only prevents screen dimming while the page remains visible. Always-on background scanning requires a native Android app with a correctly implemented foreground service.
- Raw live frames are processed in browser memory and never uploaded to the server. A small cropped JPEG preview is retained in page memory while a job is processed; successful attendance releases it automatically. Unidentified or failed jobs retain the crop locally for Admin review until it is discarded or the page closes. The Worker receives only the live face descriptor and GPS data. No review crop is persisted to D1 or R2.
- Continuous auto-punch is disabled in the scanner UI because the current face similarity threshold and candidate margin are not calibrated. Single-scan mode requires the operator to visually review the match and explicitly confirm each event. Do not re-enable unattended auto-punch until a consented onsite pilot measures false accepts and false rejects on the supported phones.
- The 100 employee / 10 minute target has not been benchmarked. Camera capture is sequential; two backend jobs are processed concurrently. Actual throughput depends on phone inference latency, GPS acquisition, how quickly employees move through the frame and network/server response times.
- Multi-cycle attendance, the standalone `KW-ATT-001` operator identity, separate portal login and mandatory Admin/Operator TOTP are implemented in source on `feature/multi-cycle-attendance-operator-security` with migrations 0014 and 0015. This feature branch has not yet passed CI or been merged/deployed to staging. Do not apply migrations 0014/0015 or deploy this source until CI passes and a fresh D1/R2/secret backup is verified.
- The database receipt proves that the API can read back the saved attendance event and its audit row. It does not prove that the camera feed was genuine or that GPS cannot be spoofed.
- GPS can be spoofed on compromised devices and validates the scanner device location, not the employee's physical location.
- No QR or employee self-punch fallback is offered.
- No standalone manager role or dashboard exists.
- Trash supports restore and guarded permanent deletion. Permanent deletion is destructive and must be tested on a production-like D1/R2 backup before live use; it is not a substitute for a documented retention policy.
- Attendance cleanup does not provide a complete D1/R2 backup or restore.
- Activity export covers the recent API result window (currently up to 250 events), not a full database backup.
- Admins can directly correct check-in/check-out times with a reason and audit trail. Employees can now request time corrections through the approval workflow; branch-transfer and payroll-reconciliation correction flows remain incomplete.
- CI now runs D1 migration application, TypeScript project checks, focused unit tests (including request-body caps, timezone/geofence rules and biometric crypto), production build and lint. Route-level integration, browser end-to-end and real-device suites are still incomplete.
- The product currently supports exactly two fixed branch workspaces. It does not yet support arbitrary workplace counts, certified offline mode, overnight shifts, breaks, split shifts or statutory/full payroll processing.

## Biometric model integration status

- The identity model remains Human 3.3.6 (`human-3.3.6-faceres-720-v1`) because existing employee templates are 1024-value Human descriptors. MiniFASNet-V2 is integrated as a separate, pinned shadow-only anti-spoof diagnostic; its scores are shown for research and do not alter attendance. No identity embedding space has been changed.
- InsightFace source code is MIT, while published pretrained model packs are non-commercial research only unless separately licensed. DeepFace is an MIT framework, but wrapped recognition/detector models carry their own licences. Silent-Face-Anti-Spoofing source is Apache 2.0; each converted ONNX artifact still requires provenance, checksum, preprocessing and target-device validation.
- MiniFASNet-V2 artifact revision, checksum, preprocessing, data path and licence caveats are documented in [BIOMETRIC-MODEL-DECISION.md](BIOMETRIC-MODEL-DECISION.md). The adapter's public model artifact is downloaded and checksum-verified; the live frame remains on-device. Do not promote it to a pass/fail attendance rule without independent evaluation.

## Biometric descriptor encryption hardening (added with migration 0012)

- New face templates and left/right samples use AES-GCM additional authenticated data bound to employee ID, model version, face view and encryption version.
- Existing version 1 descriptors remain readable without AAD; new enrollments use version 2. This keeps current staff from losing recognition during the migration.
- Wrong employee/view/model context rejects decryption, preventing a database row swap from silently reassigning a valid encrypted descriptor.
- New version 2 behavior is covered by unit tests; production key rotation, actual enrollment migration and restore verification still require an operational test.

## Employee workflow requests (added with migration 0011)

- Employees can submit auditable requests for attendance-time correction, phone/address updates and general workplace support.
- Request records are branch-scoped, tied to the authenticated employee, and have pending/approved/rejected/cancelled states.
- Approval of attendance-time corrections updates the attendance day, creates one linked correction event and records an Admin audit event. A unique event link protects against duplicate event creation on retry.
- Profile changes are limited to phone/address and use an optimistic profile-version check so a stale request cannot overwrite a newer profile.
- Employees can cancel their own pending requests; only Admins in the selected branch can review and apply changes.
- Evidence remains in private R2 and is only referenced by the request, not exposed through public object URLs.

This is an application-level request workflow, not a statutory HR grievance system. It still needs integration tests for concurrent approvals, cancellation/review races, R2 evidence authorization, and branch isolation before production use.

## Employee salary advance requests (added with migration 0013)

- Employees can request a rupee amount, a date needed and a reason. The server converts the amount to integer paise, rejects malformed amounts, limits the request to ₹10,000,000 and validates the needed-by date.
- Requests are tied to the authenticated employee and server-selected branch. The employee can see and cancel only their own pending requests.
- Admin can review requests only in the selected branch. Approval asks for the actual payment date, writes a single active `employee_advances` payroll record and links it to the request in a D1 batch. Repeated approval cannot create a second advance.
- Rejection and approval store reviewer, review timestamp, note and an audit event. A request approval is not itself proof that the money was physically paid; the Admin must enter the actual payment date after disbursement.
- Focused unit tests cover rupee-to-paise conversion, precision and invalid/over-limit values. The D1 CI migration job applies migration 0013 to its isolated test database.

## Multi-cycle attendance development track

- Migration 0014 adds `attendance_cycles`, independent per-branch daily check-in/check-out limits (1–20; default 3 each), and a legacy backfill from `attendance_days` to cycle 1.
- The central face-match flow chooses the next alternating event from the cycle ledger, rechecks the state at confirmation, and writes the challenge consumption, cycle, event, daily summary and audit in a D1 batch.
- Repeated check-ins clear the daily summary's previous checkout, while the summary preserves the first check-in for one-day attendance/payroll logic. Daily and monthly report payloads expose each cycle and completed work minutes.
- Admin correction, employee correction approval, branch assignment, attendance cleanup and permanent employee purge are being updated to keep cycle rows consistent.
- This branch is still under CI/review. Do not apply migration 0014 to staging or production until the branch is merged, the backup is verified, and the new Worker code is deployed in the matching sequence.

## Verification status

- GitHub Actions run 51370334874 (feature branch) and 51370347630 (release branch) passed on commit 93d4563e525665601d35030a5063bfd1a120cb6c: dependency installation, D1 migration tests through 0013, TypeScript, 25 focused unit tests, production build and ESLint.
- These checks do not prove face accuracy, anti-spoof resistance, GPS quality, camera compatibility, report correctness or production deployment.
- Real-device testing, API integration tests, database recovery tests and a documented pilot are still required.
- Do not use current biometric matching as the sole basis for payroll, discipline or access decisions.

## Required before a real employee pilot

1. Review and approve employee privacy notice, informed consent, retention and deletion policy.
2. Review the exact licence of Human, the MiniFASNet ONNX artifact, ONNX Runtime Web and every distributed model/weight.
3. Build automated tests for authentication, role restrictions, attendance transitions, reports, GPS, leave, file access and face confirmation.
4. Verify both devices show the same `branch@commit` fingerprint after release and that the mobile browser loaded the current Worker app shell.
5. Test actual Android phones and browsers, including print, screen replay and recorded-video presentation attempts. Run controlled 10-, 50- and 100-person continuous-session timing tests and record capture, GPS, match, confirmation and receipt latencies.
6. Test check-in/out inference with no check-in, check-in/no checkout, already completed, inactive, trashed, ambiguous and unknown people. Verify duplicate attempts cannot create a second event.
7. Keep the browser in the foreground during the web scanner pilot. Build a separate native Android foreground-service app only if background camera/GPS is a hard requirement.
8. Verify employee photo privacy and D1/R2 deletion behaviour.
9. Add and test an attendance correction and recovery path.
10. Export and restore a test database and R2 objects, then complete a limited pilot alongside the existing attendance process.

## Additional workforce requirements implementation track

The base branch `feature/workforce-requirements-implementation` and follow-on branch `feature/multi-cycle-attendance-operator-security` contain these source changes in addition to the centralized face-attendance work:

| Requirement | Source status |
|---|---|
| Separate Staff Attendance / Employee / Admin portals with login-ID fields and distinct login screens | Implemented on the feature branch; CI and end-to-end validation pending |
| Separate `KW-ADMIN-001`, `KW-ATT-001` and `KW-B1/B2-###` login identities; server validates the selected portal before issuing a session | Implemented on the feature branch; requires migration 0015 and CI/integration verification |
| Mandatory Admin and Attendance Operator authenticator (Aegis / Microsoft Authenticator TOTP) with AES-GCM encrypted secret storage | Implemented on the feature branch; requires migration 0015 and `AUTH_TOTP_ENCRYPTION_KEY` Worker secret; recovery/restore runbook and staging verification still required |
| Branch 1 / Branch 2 selection on the login screen | Implemented in source; production requires migration 0009 |
| One standalone `KW-ATT-001` Attendance Operator account with branch 1/2 grants and Admin override | Implemented on `feature/multi-cycle-attendance-operator-security`; requires migration 0015 and staging verification |
| Employee categories and Service subcategories | Implemented in source; production requires migration 0010 |
| Full-time / Part-time shift defaults and employee overrides | Implemented in source; production requires migration 0010 |
| Admin-configured flat late deduction per late day | Implemented in source; not a statutory payroll engine |
| Effective-dated daily wage history | Implemented in source; requires migration 0010 |
| Per-employee OT, advance and payroll adjustment entry | Implemented in source; requires migration 0010 |
| Daily / weekly / monthly admin reporting, category filter and export | Implemented in source; API/UI tests still required |
| Employee monthly payroll summary and attendance breakdown bars | Implemented in source; API/UI tests still required |
| Employee attendance dashboard earnings snapshot (earned wages, OT, late deductions, advances, additions and net estimate) | Implemented in source; API/UI tests still required |
| Historical late-deduction amount captured at check-in | Implemented in source for new face-attendance punches; older records without metadata use the current configured rate as a fallback |
| 700 KiB profile-photo auto-compression and matching API limit | Implemented in source |
| Permanently spinning scanner indicator | Fixed in source by limiting the camera overlay to active capture stages |
| Today's verified attendance in date-range reports | Fixed in source; needs report fixtures and device/API verification |

### Explicit limitations / not complete

- The browser scanner cannot continue camera/GPS when the browser is hidden, closed or another app is in the foreground. It stops the camera and GPS watcher when the page becomes hidden. A native Android foreground-service app is required for the requested multitasking/background workflow; it is not part of this branch.
- GPS reports current device accuracy dynamically, but the acceptance ceiling and geofence remain Admin-controlled. The app does not silently widen these limits.
- The face threshold (0.62) and top-candidate margin (0.08) remain provisional. No representative false-accept/false-reject calibration or certification has been performed.
- MiniFASNet-V2 remains a non-blocking shadow diagnostic and is not used as a pass/fail gate.
- The 100-employee / 10-minute goal has not been benchmarked on the target Android phones. No speed guarantee is claimed.
- Payroll is a basic attendance-linked wage statement. Admin can record overtime and advances; employees can request advances, which only become payroll deductions after Admin approval and actual payment-date entry. The system does not yet maintain an advance-repayment schedule, statutory deductions, payslip settlement or a full payroll ledger.
- Payroll entry correction/void UI, advance-repayment schedules and generalized per-module delete/restore coverage remain incomplete. Employee, holiday and activity retention paths do not imply every entity has a permanent-delete screen.
- Branch selection and employee category / shift settings depend on migrations 0009 and 0010; employee workflows, context-bound descriptor encryption and salary-advance requests require 0011–0013; configurable cycles and standalone operator/TOTP require 0014–0015. Apply pending migrations only after a fresh verified D1 export, R2 inventory/backup, and encryption-key backup.
- Existing legacy employees remain unassigned until an Admin selects the correct branch. Do not assume Branch 1 for every employee.
- Local D1 migration execution and static CI checks do not prove production migration safety or correctness of payroll/attendance calculations. Production D1/R2 restore and end-to-end API/browser/phone tests remain outstanding.
