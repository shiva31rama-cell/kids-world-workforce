# Engineering hardening and reference patterns

**Scope:** Kids World Workforce, branch `feature/production-hardening`. This is an engineering hardening record, not a production-security certification.

## External reference patterns

- **eGov DIGIT** is a useful Indian digital-public-infrastructure reference for shared registries, common authentication/authorization, workflow and notification services, and role-based multi-tenant service delivery. We reuse the service-boundary and workflow principles at this app’s smaller scale; we are not importing DIGIT’s distributed platform. See [DIGIT platform overview](https://docs.digit.org/platform) and [eGov DIGIT](https://egov.org.in/digit/).
- **Frappe HRMS** is a useful workflow reference for employee lifecycle, onboarding, leave, attendance, shifts, advances and payroll. We use workflow concepts, not its framework or database model. See [Frappe HR documentation](https://docs.frappe.io/hr/introduction).
- **OpenCRVS** is a useful high-assurance workflow reference: auditable history, controlled correction requests and authorization, and privacy controls. Attendance corrections should include a reason, actor identity, before/after state and durable audit entry. See [OpenCRVS features](https://www.opencrvs.org/product/features) and [security architecture](https://www.opencrvs.org/product/technology).
- **MOSIP** is a useful architecture reference for modular boundaries, open standards, data privacy and secure-by-default design. Our Cloudflare Worker/D1 deployment remains a small monolith; do not introduce distributed services without a measured need. See [MOSIP principles](https://www.mosip.io/mosip_project) and [MOSIP architecture](https://docs.mosip.io/1.2.0/readme/technology/architecture).
- **CompreFace** is a self-hostable face-recognition REST service released under Apache-2.0. It is a candidate for a separately hosted evaluation, not an automatic replacement for the current browser model. Test model artifacts, performance, data handling and commercial suitability before integration. See [CompreFace source and licence](https://github.com/exadel-inc/CompreFace).
- **NIST FRTE** shows why face thresholds must be measured on representative data: false matches and false non-matches vary with image quality and demographic conditions. A similarity value is not an accuracy percentage or proof of liveness. See [NIST FRTE demographic differentials](https://pages.nist.gov/frvt/html/frvt11.html).

## Hardening in this implementation track

- Private file authorization is branch-scoped for Admins and additionally owner-scoped for employee accounts.
- Employee profile edits and transfers now persist account/access changes, branch history, wage history, legacy branch assignment and audit updates in one D1 batch.
- Effective wage calculations are selected by both work date and the branch that owned that date, with transfer timestamps interpreted in the branch's local business timezone.
- Missing branch settings rows are initialized with safe defaults and NULL GPS coordinates; attendance remains blocked until the Admin saves the real workplace pin.
- Continuous biometric auto-punch is disabled in the scanner UI until the model is calibrated; every current single-scan event requires operator confirmation.
- Branch history and private-file authorization use shared, unit-tested helpers.

- Profile photo changes and employee-document uploads use conditional D1 writes after the R2 upload. A transfer/Trash race cannot report a successful attachment; old profile/face media is queued in D1 before cleanup, and unattached uploads are deleted or logged for cleanup.

## Security boundaries

- A browser-generated face descriptor can be modified or replayed by a hostile client. Browser-side blink and anti-spoof checks are defence-in-depth, not trusted camera attestation. High-assurance identity proof requires trusted capture hardware or a managed native app and a separately evaluated biometric service.
- Face similarity thresholds are provisional until false-accept and false-reject rates are measured on consented, representative staff/device samples. Continuous auto-punch is therefore disabled in the scanner; use the single-scan flow, visually review the matched employee and explicitly confirm each attendance event until the pilot gate is passed.
- GPS coordinates come from the client device. Server timestamp, accuracy and geofence checks help, but a browser client can potentially spoof location. GPS alone is not tamper-proof proof of presence.
- D1 and R2 cannot participate in one atomic transaction. Permanent deletion still needs a durable cleanup/outbox design and tested retries before it can be described as crash-proof.
- Basic wage statements are not statutory payroll, payslip settlement or a complete accounting ledger.
- Static CI checks and local migration application do not certify production Worker, D1/R2 data, biometric accuracy, GPS accuracy or real Android devices.

## Release gates

Before handover: apply migrations to a backed-up staging database; run schema and API tests; verify branch isolation with two Admin workspaces and employee accounts; verify request approval/correction audit; exercise attendance idempotency and recovery; test face false-accept/false-reject behaviour on target phones; test GPS indoors and outdoors; and prove D1 plus R2 restore from backup. Do not promote a feature merely because it compiles.


## Additional hardening in the production-hardening branch

- Employee Trash records face-sample R2 cleanup work in a D1 outbox in the same batch that disables the account and removes biometric references.
- Employee permanent purge now commits all discovered private-media keys into the D1 cleanup outbox in the same batch as the relational deletion. R2 deletes run after the D1 commit and can retry after failure; an oversized (>200 objects) per-employee inventory is rejected before any database mutation so one request cannot perform an unbounded purge. R2 deletion is attempted after the database commit; failures remain retryable and are retried when the Admin opens Trash. This avoids deleting an image before the database's Trash transition commits.
- Permanently removed activity entries are copied into a separate deletion ledger in the same D1 batch that removes the trashed event. SQLite triggers reject normal application UPDATE and DELETE statements against this ledger. The Admin Activity page exposes the target action, original date, deletion administrator and reason. A database owner with direct D1 privileges remains outside this in-app control boundary; this is not a cryptographic or external WORM audit service.
- Per-employee holiday totals are calculated only across dates the employee was assigned to the selected branch, rather than subtracting the branch-wide working-day count from an individual's tenure. This avoids inflated holiday totals for new joiners and branch transfers.


## Manual attendance and Free-tier operating posture

- A branch attendance operator or Admin may use the manual fallback only for the current business date after checking the employee against the business's signed manual register or other approved evidence. The endpoint requires a reason, stores the actor in the audit trail and writes NULL GPS values with an explicit `manual` source. It must never manufacture coordinates or make manual attendance look like a face/GPS-verified punch.
- Face confirmation challenge consumption and the attendance event now use one D1 batch. The event stores a unique `face_challenge_id` so replaying the same challenge returns the existing event rather than producing a second punch. The employee must still be active, assigned to the same branch and in the correct daily attendance state.
- The Admin dashboard auto-refresh is reduced from every 45 seconds to every 3 minutes and only refreshes while the page is visible; manual Refresh remains available. This reduces idle Worker invocations and unnecessary D1 reads on the Free plan.
- A per-isolate non-extractable AES-GCM CryptoKey is cached to avoid repeated key imports during multi-view biometric matching. Plaintext descriptors are not cached by this optimisation.
- Free-tier deployment must be monitored for request, CPU, D1 row-read/write, database-size and R2 storage/operation usage. Do not enable unattended/background scanning, frequent polling, large image uploads or unbounded cleanup tasks on a Free-tier assumption. These controls reduce consumption; they do not provide a Cloudflare SLA or guarantee that quota exhaustion cannot interrupt service.

- Admin and approved employee attendance-time correction SQL is shared and unit-tested against the migrated D1 schema. Adding a checkout to a record with no checkout assigns `manual` provenance and a correction reason with NULL GPS; clearing checkout clears the method/reason/location metadata. This prevents migration 0016 CHECK constraints from making correction workflows fail or falsely asserting GPS verification.

- Browser API calls now have bounded read/write/upload deadlines. Timed-out or disconnected mutations are treated as uncertain, not failed; ordinary writes are not replayed automatically. Only the challenge-idempotent face confirmation may retry the same token. Face descriptor decrypt fan-out is capped at 12, challenge cleanup at 25 rows per match request, and R2 cleanup at 10 objects per request.

- Migration 0016 does not infer biometric verification from GPS alone. A legacy attendance day receives `face` provenance only when an associated same-branch/date `attendance_events` row has `metadata_json.method='face-match'` and complete GPS fields; other historical rows remain `legacy`.
