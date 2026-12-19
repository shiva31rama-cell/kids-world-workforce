# Kids World Workforce

Employee management and face-based attendance for one workplace.

**Active development branch:** `feature/centralized-biometric-attendance`  
**Production status:** not approved for live employee attendance until the acceptance tests below pass.

## Product scope

- One Admin workspace and employee accounts. The only stored account roles are `admin` and `employee`; employee role is assigned by the server during registration.
- Admin-managed employee records: full name, email, phone, designation, joining date, fixed daily rate, initial password, profile photo and face-matching consent.
- Automatic employee IDs (`KW-0001`, `KW-0002`, ...). An employee ID is a record identifier, not an authentication credential.
- Admin-only central face attendance. Employees can view their own profile, requests and reports; they cannot self-punch.
- MiniFASNet-V2 ONNX runs one additional presentation-attack frame in non-blocking shadow mode after the existing Human check; its score is diagnostic only and does not gate attendance.
- Front/rear camera switching, a pre-warmed and browser-cached face engine, 720px descriptor preprocessing, quality-gated 3–5-view face enrollment, blink/anti-spoof/liveness signals, per-stage scan diagnostics, server-side descriptor comparison, short-lived confirmation and workplace geofence validation.
- Face capture and GPS collection run concurrently. A recent validated location is reused only for a quick Admin confirmation; otherwise a fresh GPS fix is required. The server enforces its own GPS age, accuracy and geofence limits.
- After a punch, the scanner reads the event and its audit row back from D1 and displays their record IDs as a save receipt. This verifies the database write; it does not certify that the person was physically present or defeat a modified browser.
- Daily register, monthly employee reports, approved leave/absence requests, holidays, Trash/restore and attendance cleanup.
- QR badge attendance and employee self-punch are retired. The QR routes return HTTP 410 and the UI does not offer QR attendance.

## Technology

- React 19, TypeScript, Vite and Tailwind CSS
- Nitro server routes on Cloudflare Workers
- Cloudflare D1 for workforce and attendance records
- Cloudflare R2 for private profile photographs and supporting documents
- HTTP-only sessions, PBKDF2-SHA-256 password hashing
- `@vladmandic/human` 3.3.6 in the browser for face detection, descriptors, gestures, blink, anti-spoof and liveness signals; one-frame MiniFASNet-V2 ONNX shadow scoring uses ONNX Runtime Web and never gates an attendance decision; reference images pass face-size, framing, brightness and blur heuristics; 3–5 sample descriptors are normalized and averaged into one stored template
- AES-GCM encryption for stored face descriptors
- Server-side Haversine distance and GPS-accuracy validation
- SheetJS for Excel exports

## Face verification limitations

The Human library is MIT-licensed, but verify the licence of any model weights or third-party assets included in a distribution before commercial use. The current implementation runs face capture and liveness signals in the browser. MiniFASNet-V2 is loaded lazily from pinned public CDN/model URLs, verifies its model checksum, and processes one face crop locally in shadow mode; only its diagnostic scores and timings are shown. A browser is controlled by the device owner, so client-side liveness checks are not a security boundary and can be bypassed by a modified client or direct API call made with an authorized Admin session.

The library author describes its anti-spoof/liveness models as quick checks with room for improvement, not a certified liveness guarantee. Face similarity and GPS are signals, not proof of identity or physical presence. A printed photo, screen replay, recorded video, twins/lookalikes, lighting variation and device differences must be tested. Do not promise that the app is spoof-proof or use the current browser-only signals as the sole basis for payroll or disciplinary decisions.

The server decrypts stored reference descriptors only for comparison and does not send the stored descriptor to the browser. Live frames and additional enrollment sample images are processed in browser memory; the helper sends only the live descriptor or pooled enrollment descriptor, not the raw video frame or additional sample photos. The main employee profile photo is still uploaded to private R2 storage. Verify the actual network traffic before onboarding real employees. The descriptor space remains `human-3.3.6-faceres-720-v1`; pooling 3–5 descriptors keeps the 1024-value descriptor contract, so no D1 schema migration is needed. The current quality gates are conservative heuristics and must be calibrated on representative phones and lighting before use in consequential decisions.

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

- Worker: `kids-world-workforce`
- D1: `kids-world-workforce`, binding `DB`
- R2: `kids-world-workforce-media`, binding `MEDIA`
- Required secrets: `BOOTSTRAP_SECRET` for initial owner provisioning and `FACE_TEMPLATE_ENCRYPTION_KEY` for face templates. Remove the one-time bootstrap secret after initial setup if it is still present.

D1 data and R2 files use separate storage quotas. Employee photos and documents are stored in R2; attendance rows, face descriptors and metadata are stored in D1. Do not estimate total storage from D1 alone.

## Known work still required

- Automated unit, integration and browser tests; current CI checks TypeScript, build and lint, not end-to-end attendance correctness.
- Re-enrol every existing employee face template after deploying the `human-3.3.6-faceres-720-v1` preprocessing version.
- Physical phone testing of live face matching, first-load and cached-load timing, printed-photo and screen/video replay attempts, camera switching and GPS.
- Calibrate face-size, brightness and blur heuristics on a representative, consented device/image test set.
- Independent biometric accuracy and presentation-attack evaluation.
- Evaluate InsightFace, Silent-Face-Anti-Spoofing and DeepFace only after exact model-weight provenance, model licences, inference preprocessing and target-device runtime are verified. See [BIOMETRIC-MODEL-DECISION.md](docs/BIOMETRIC-MODEL-DECISION.md).
- Stronger server-verifiable liveness; current client-side liveness is not tamper-resistant.
- Attendance correction workflow and safe recovery if a scan fails or is recorded incorrectly.
- Permanent data-erasure design that accounts for D1 foreign keys, R2 objects, exports and Cloudflare Time Travel.
- Storage measurement/monitoring for D1 and R2.
- Written data retention, consent and offboarding policies.
- Backup and restore drill.
- Updated operator and employee onboarding instructions.

See [docs/IMPLEMENTATION-STATUS.md](docs/IMPLEMENTATION-STATUS.md) and [docs/CLIENT-PREREQUISITES.md](docs/CLIENT-PREREQUISITES.md).

Never commit employee records, photos, descriptors, passwords, tokens or secrets.
