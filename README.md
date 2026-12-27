# Kids World Workforce

Employee management and face-based attendance for two isolated branch workspaces in one application, one Cloudflare Worker and one D1 database.

**Active hardening branch:** `feature/production-hardening` (includes branch/workforce requirements, migration 0016, manual attendance fallback and deletion/media safeguards)  
**Release branch:** `release/kids-world-workforce` (release candidate; requires all handover gates)  
**Production status:** not approved for live employee attendance until the acceptance tests below pass.

## Product scope

- One Admin workspace and employee accounts. The only stored account roles are `admin` and `employee`; employee role is assigned by the server during registration.
- Admin-managed employee records: full name, email, phone, designation, joining date, fixed daily rate, initial password, Active/Inactive account status, profile photo and face-matching consent. Status changes enable/disable the linked login and revoke existing sessions.
- Employee and holiday Trash: move records to Trash, restore employee records with their preserved Active/Inactive status, or permanently purge trashed records. Employee purge removes linked attendance rows/events, leave requests, supporting documents, profile images, evidence files, face templates, scan challenges and QR credentials; a minimal admin deletion audit is retained. The linked login row is anonymised and disabled only where needed to preserve historical foreign-key attribution.
- Automatic employee IDs (`KW-0001`, `KW-0002`, ...). An employee ID is a record identifier, not an authentication credential.
- Admin or one branch-authorized attendance operator runs the central face scanner for the selected branch. Employees can view their own profile, requests and reports; ordinary employees cannot self-punch or access a branch-wide roster.
- Front/rear camera switching, a pre-warmed and browser-cached face engine, 720px descriptor preprocessing, quality-gated 3–5-view face enrollment, a two-blink challenge, browser anti-spoof/liveness signals and per-stage diagnostics.
- **Current attendance operation:** single-scan mode only. Each scan checks face quality, two blinks, browser liveness signals and workplace GPS, then shows the matched employee and profile photo for explicit operator confirmation. Continuous auto-punch is disabled in the UI until the match threshold is calibrated on real, consented samples from the actual devices.
- The server identifies against active, enrolled employees in the selected branch and infers the next action from that employee's daily attendance. A one-use, short-lived challenge is bound to the employee, branch and operator. The operator must visually review the match and explicitly confirm; ambiguous, stale, expired, duplicate or failed matches are not punched.
- Each single scan obtains a fresh high-accuracy GPS fix. The Worker independently checks its timestamp (within 60 seconds), configured accuracy and uncertainty-aware workplace geofence. The continuous-session GPS monitor remains in source but its auto-punch UI is locked pending biometric validation.
- After a punch, the scanner reads the event and its audit row back from D1 and displays their record IDs as a save receipt. This verifies the database write; it does not certify that the person was physically present or defeat a modified browser.
- Daily register, monthly employee reports, leave/absence requests, employee-submitted attendance corrections, profile/general requests and salary-advance requests with Admin approval, holidays, Trash/restore/permanent deletion and attendance cleanup.
- **Audited manual fallback:** an Admin or currently authorized branch operator can record a current-business-date check-in/out when the camera/GPS workflow is unavailable. The operator must select the employee, enter the actual time and a reason; the actor is audited and the event is marked Manual with NULL GPS. It is not presented as a face/GPS-verified event and must be supported by the business's paper register.
- QR badge attendance and employee self-punch are retired. The QR routes return HTTP 410 and the UI does not offer QR attendance.
- Permanent employee deletion requires the exact employee ID plus an audit reason; permanent holiday deletion requires an explicit phrase and audit reason. Only records already in Trash can be permanently removed. This is irreversible and must be used in line with applicable employment/payroll record-retention rules.

## Release and operations

- [180-minute go-live rehearsal](docs/GO-LIVE-WINDOW.md) — backup/restore, migration rehearsal, branch/device tests, Free-tier checks and explicit no-go conditions.
- [Cloudflare Free-tier operating plan](docs/FREE-TIER-OPERATIONS.md) — quotas, bounded work, request timeouts, graceful degradation and usage monitoring.
- [Production handover checklist](docs/PRODUCTION-HANDOVER-CHECKLIST.md) — acceptance gates required before replacing the live register.

## Two-branch workspaces

The application supports **Branch 1** and **Branch 2** with separate employee, attendance, request, holiday, report, activity and settings data. Admins can switch branch workspaces; employee access is resolved from the employee's assigned branch by the Worker. The database schema and rollout steps are documented in [docs/BRANCH-WORKSPACES.md](docs/BRANCH-WORKSPACES.md).

Migrations `0009_two_branch_workspaces.sql` through `0016_manual_attendance_fallback.sql` are additive and must be reviewed and applied in sequence to the intended D1 environment only after a verified backup. Existing employees remain unassigned until the owner confirms each branch. Branch 2 deliberately starts without GPS coordinates and must be configured separately in Settings.

- The `deploy` and `db:migrate:remote` scripts both require the reviewed `release/kids-world-workforce` branch. Local migration testing remains available from feature branches.

## Technology

- React 19, TypeScript, Vite and Tailwind CSS
- Nitro server routes on Cloudflare Workers
- Cloudflare D1 for workforce and attendance records
- Cloudflare R2 for private profile photographs and supporting documents
- HTTP-only sessions, PBKDF2-SHA-256 password hashing
- `@vladmandic/human` 3.3.6 in the browser for face detection, descriptors, gestures, two-blink verification, anti-spoof and liveness signals; enrolled reference images pass face-size, framing, brightness and blur heuristics; the front descriptor and left/right view descriptors are stored separately (reference images in private R2, encrypted descriptors in D1); server matching uses the mean of each employee's two strongest view similarities; only face models are warmed up and model weights are cached by the browser when supported
- AES-GCM encryption for stored face descriptors
- Server-side Haversine distance and GPS-accuracy validation
- SheetJS for Excel exports
- A separately versioned MiniFASNet-V2 ONNX anti-spoof research diagnostic through ONNX Runtime Web 1.31.1. It runs in shadow-only mode and never replaces the Human identity descriptor or changes an attendance decision.

## Face verification limitations

The Human library is MIT-licensed, but verify the licence of any model weights or third-party assets included in a distribution before commercial use. The current implementation runs face capture and liveness signals in the browser. A browser is controlled by the device owner, so client-side liveness checks are not a security boundary and can be bypassed by a modified client or direct API call made with an authorized Admin session.

The library author describes its anti-spoof/liveness models as quick checks with room for improvement, not a certified liveness guarantee. Face similarity and GPS are signals, not proof of identity or physical presence. A printed photo, screen replay, recorded video, twins/lookalikes, lighting variation and device differences must be tested. Do not promise that the app is spoof-proof or use the current browser-only signals as the sole basis for payroll or disciplinary decisions.

The server decrypts stored reference descriptors only for comparison and does not send them to the browser. Live camera frames are processed in browser memory; only the live descriptor and GPS fix are sent to the authenticated Worker. During matching, a cropped JPEG preview is held temporarily in page memory: it is released when attendance is saved, or retained locally for Admin review when the employee cannot be identified or processing fails. That failed-scan preview is not uploaded to R2 or persisted in D1. Enrollment reference images are different: the main profile photo and the additional left/right face samples are uploaded to private R2 storage, while their descriptors are encrypted with AES-GCM in D1. Verify actual network traffic and obtain consent for this enrollment-image storage before onboarding employees. The descriptor space remains `human-3.3.6-faceres-720-v1`; front/left/right descriptors remain 1024 values. Migration `0012_face_descriptor_aad.sql` adds encryption-version metadata for context-bound AES-GCM authentication. Existing version 1 descriptors remain readable; new enrollments use version 2 bound to employee ID, model version and face view. The current quality gates and similarity thresholds are provisional and must be calibrated on representative phones and lighting before use in consequential decisions.

## Same-build check across devices

The authenticated app header shows a build fingerprint in the form `branch@commit`. Compare this exact value on the laptop and phone while both are opened at the same Worker URL. A different value means the devices are not running the same release (for example, one is on a local development server, an older Worker deployment, or a different URL/branch). The fingerprint is generated from the Git branch and commit at build time.

The app shell uses `public/_headers` to request fresh HTML while allowing content-hashed Vite assets to be cached. After a release, close the old tab and reopen the exact Worker URL; on mobile Chrome, use Reload from the browser menu. Do not clear browser storage while an attendance queue is still processing. This cache policy does not deploy new code by itself: the Worker must still be deployed from the canonical branch.

## Continuous scanner behavior and limits

- Keep the attendance page open and visible while the camera session is active. The scanner requests a screen wake lock where supported, pauses and stops the camera when the browser tab becomes hidden, and drains jobs that were already submitted.
- This is a browser-side in-memory queue, not a durable Cloudflare Queue. Closing/reloading the page can interrupt captures and any jobs that have not yet been submitted. Do not close the page until the queue has drained and the register has been checked.
- Raw live frames are processed in browser memory and are never uploaded to the server. A small cropped JPEG preview is kept only in page memory while a job is being matched; successful attendance releases it automatically. Unidentified or failed jobs retain that crop locally for Admin review until the Admin discards it or the page closes. The Worker receives only the live face descriptor and GPS data.
- A normal web page cannot keep camera capture and continuous GPS running while the user switches to another app or backgrounds/closes the browser. Always-on background capture requires a native Android app with an Android foreground service and its own permission, notification, privacy and battery lifecycle handling.
- The face capture, challenge and single-scan flow have passed repository CI only. The 50–100 employee/10-minute target, device-specific capture speed, face false-match rate and anti-spoof performance have not been measured. Do not present the target as achieved until an onsite test with consented employees and actual phones passes.

## Attendance rules

- One check-in and one check-out per employee per Asia/Kolkata business date.
- One configured workplace/geofence.
- Existing starting defaults: 100 m radius and 35 m maximum GPS uncertainty. Confirm them at the actual workplace; do not widen them just to bypass errors.
- Server requires a fresh GPS timestamp (within 60 seconds) and accuracy of at least 1 m and within the configured limit.
- Late arrivals are included in attended days.
- Attendance percentage = (present, including late) / (scheduled working days minus approved leave and approved excused absence) × 100.
- If the denominator is zero, the rate is N/A.
- Current and future days, holidays, and dates before joining are not treated as absences.
- Approved absence explanations remain distinct from approved leave and from attendance.

## Repository map

- `src/pages/Index.tsx` — Admin and employee application screens
- `src/features/attendance/AttendanceScanner.tsx` — central face scanner
- `src/features/settings/SettingsPanel.tsx` — workplace, GPS, shift and weekly-off settings
- `src/lib/face-recognition.ts` — browser-side face capture and liveness signals
- `src/lib/location.ts` — GPS collection
- `server/routes/api/[...path].ts` — API routes and authorization
- `server/utils/face.ts` — face descriptor validation, AES-GCM encryption and similarity
- `server/utils/workforce.ts` — shared auth, date, location and workforce utilities
- `migrations/` — D1 schema migrations
- `wrangler.jsonc` — Cloudflare Worker, D1 and R2 bindings

## Local commands

Requires Node.js 22.22+ and pnpm 10.

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm lint
pnpm dev
```

Deployment is intentionally separate from verification:

```powershell
pnpm deploy
```

Do not deploy until the active branch, bindings, secrets, migration history, successful CI, backup procedure and test results are checked. Do not run remote migrations merely to start the app. Never reset or recreate the production D1 database.

## Cloudflare resources

- [Cloudflare Free-tier operating plan](docs/FREE-TIER-OPERATIONS.md) — published limits, request/CPU budgets, D1/R2 monitoring, graceful degradation and performance practices.

- Worker: `kids-world-workforce`
- D1: `kids-world-workforce`, binding `DB`
- R2: `kids-world-workforce-media`, binding `MEDIA`
- Required secrets: `BOOTSTRAP_SECRET` for initial owner provisioning and `FACE_TEMPLATE_ENCRYPTION_KEY` for face templates. The face key must be base64-encoded 32 random bytes. Remove the one-time bootstrap secret after initial setup if it is still present.

D1 data and R2 files use separate storage quotas. Employee photos and documents are stored in R2; attendance rows, face descriptors and metadata are stored in D1. Do not estimate total storage from D1 alone.

## Known work still required

- CI now applies all D1 migrations to a local test database and runs focused unit tests, TypeScript, build and lint. API integration, full browser end-to-end and physical-device tests are still incomplete.
- Check each stored template model version before pilot. Re-enrol only employees whose template version differs from `human-3.3.6-faceres-720-v1`; retain version 1 encryption compatibility until all required migrations and backups are verified.
- Physical phone testing of live face matching, first-load and cached-load timing, printed-photo and screen/video replay attempts, camera switching and GPS.
- Calibrate face-size, brightness and blur heuristics on a representative, consented device/image test set.
- Independent biometric accuracy and presentation-attack evaluation.
- Evaluate InsightFace, Silent-Face-Anti-Spoofing and DeepFace only after exact model-weight provenance, model licences, inference preprocessing and target-device runtime are verified. See [BIOMETRIC-MODEL-DECISION.md](docs/BIOMETRIC-MODEL-DECISION.md).
- Stronger server-verifiable liveness; current client-side liveness is not tamper-resistant.
- Employee-requested attendance-time corrections, phone/address updates, general requests and salary-advance requests now have Admin approval workflows; broader status, branch-transfer and payroll-reconciliation correction coverage is still incomplete.
- Confirm retention and recovery handling for exported files and Cloudflare Time Travel snapshots; application-level employee/holiday deletion now removes linked D1 rows and tracked R2 objects while retaining a minimal audit.
- Storage measurement/monitoring for D1 and R2.
- Written data retention, consent and offboarding policies.
- Backup and restore drill.
- Updated operator and employee onboarding instructions.

See [docs/EMPLOYEE-RECORD-LIFECYCLE.md](docs/EMPLOYEE-RECORD-LIFECYCLE.md), [docs/IMPLEMENTATION-STATUS.md](docs/IMPLEMENTATION-STATUS.md) and [docs/CLIENT-PREREQUISITES.md](docs/CLIENT-PREREQUISITES.md).

Never commit employee records, photos, descriptors, passwords, tokens or secrets.

## Workforce requirements implementation track

The isolated branch `feature/workforce-requirements-implementation` adds the following work on top of the centralized attendance branch while retaining its existing blue/white workspace layout and navigation pattern:

- The sign-in screen offers **Staff Attendance**, **Employee** and **Admin** entry choices, plus Branch 1 / Branch 2 selection. Admins choose their active workspace; employee and operator accounts are resolved to their assigned branch by the Worker.
- One branch-scoped attendance operator can be granted to an active employee account per branch. Admins can always operate attendance. Operator access is audited and is revoked when an employee is deactivated, moved to Trash or transferred to another branch.
- Employee profiles support staff category (Girls, Supervisors, Managers, Service), Service subcategory (Housekeeping, Security, Maintenance), Full-time / Part-time classification, employee shift overrides and optional employee-specific late deductions.
- Branch settings support separate Full-time and Part-time shift windows, late grace minutes and a branch-level fixed deduction amount per late day. Shift start is used to determine late status at check-in.
- Daily, weekly and monthly admin report ranges, category filtering and Excel payroll export are available. Employee reports remain scoped to the signed-in employee.
- Admin payroll actions record overtime minutes/rate, employee advances and explicit additions/deductions. Employee advance requests create a payroll advance only after Admin approval and recording the actual payment date. Reports show earned wages, overtime, late deductions, advances, adjustments and net pay. Daily wage changes are effective-dated so previous reports retain earlier rates.
- Employees also see an earnings snapshot on their attendance dashboard, with a link to the detailed monthly attendance/payroll report. Late-deduction amounts are read from the check-in event metadata for new face-attendance entries so a later Admin rate change does not rewrite that earlier punch's deduction.
- Front profile photos are automatically compressed in the browser to a maximum of 700 KiB and the upload API enforces the same limit.

### Important attendance and release limits

- The source retains a continuous capture and bounded queue implementation, but the UI is intentionally locked in this branch. Use single-scan mode so the operator sees the matched profile and confirms each record. Re-enable continuous auto-punch only after an onsite pilot demonstrates acceptable false-accept/false-reject rates across consented employees, lighting and supported phones.
- The 1:N similarity threshold (0.62) and candidate margin (0.08) are provisional and are not calibrated on a representative workforce/device dataset. No biometric system can promise zero false accepts. Do not use it as the sole evidence for payroll or discipline.
- MiniFASNet-V2 remains a shadow-only diagnostic. It does not gate attendance or establish certified presentation-attack resistance.
- GPS quality is updated from device fixes and compared with the Admin-configured branch accuracy/geofence rules. The app does not automatically relax these security limits when a phone reports poor accuracy.
- A browser/PWA cannot continue camera and GPS capture reliably after the page is hidden, the browser is closed or another application is foregrounded. The web scanner intentionally pauses when hidden. True background scanning requires a separate Android foreground-service application, with Android camera/location permissions, a persistent notification, lifecycle handling and physical-device tests. That native app is not included in this web branch.
- The 50–100 employee / 10-minute throughput target has not been measured. The scanner has not passed a 100-person, 10-minute real-device benchmark.
- Payroll entries currently support recording and reporting; a full advance repayment schedule, statutory payroll/tax calculation, overtime approval workflow and payroll settlement ledger are not included.

Before release, back up D1, R2 and the face-template encryption key; review and apply migrations `0009`–`0016` in sequence; assign existing employees to the correct branch; configure and field-test each branch GPS pin; re-enrol only outdated face-model versions; and complete the acceptance/pilot tests. These migrations have only been applied to the isolated CI local D1 database; they have not been applied to production. Manual attendance is a reasoned, operator-only fallback with GPS fields left NULL, not a substitute for face/GPS verification.
