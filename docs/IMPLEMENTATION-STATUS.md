# Implementation Status

This document distinguishes code that exists in this branch from features that still require configuration, integration or verification.

## Implemented in source (not yet production-verified)

- React + TypeScript responsive web interface.
- No fictional demo employee seed data in the new application entry page.
- Initial owner setup using a one-time server secret.
- Email/password authentication with server-managed HTTP-only sessions.
- PBKDF2-SHA-256 password hashing and forced initial password change.
- Admin/employee authorization checks on API endpoints.
- D1 SQL migration for users, employees, sessions, attendance, requests, holidays, settings and audit events.
- R2 private image upload/read API with MIME/signature/size checks.
- Browser camera selfie capture.
- Browser geolocation capture.
- Server-side Haversine geofence evaluation with GPS accuracy uncertainty handling.
- One check-in and one check-out per employee per Asia/Kolkata date.
- Attendance events and administrative audit entries.
- Employee management and account provisioning.
- Leave/absence request submission and administrator review.
- Weekly holiday and special holiday settings.
- Monthly attendance calculation API and Excel exports.
- Responsive mobile navigation and narrow-screen layout rules.

## Not implemented / not claimed

- Automated face identity matching.
- Face liveness / anti-spoofing.
- Native Android background geofence events.
- Offline attendance queue and synchronization.
- Push notifications.
- SMS/OTP delivery.
- Email password reset.
- Multiple branches.
- Rotating, split or overnight shifts.
- Overtime, breaks, half-days and payroll.
- Automated backup/restore.
- Production monitoring alert delivery.
- Independent security penetration test.
- Real employee onboarding and owner-approved policies.

## Required before production

1. Complete docs/CLIENT-PREREQUISITES.md.
2. Create D1 and R2 resources in the owner's Cloudflare account.
3. Replace the D1 database ID placeholder in Wrangler configuration.
4. Apply the SQL migration.
5. Set the one-time BOOTSTRAP_SECRET, create the owner, then delete the secret.
6. Confirm Nitro/Cloudflare build output and Worker bindings.
7. Run build, lint, API tests and device/viewport tests.
8. Perform backup/restore and security review.
9. Obtain appropriate privacy/legal review before collecting real employee records, photos or location evidence.

## Verification status

The GitHub source changes are not considered tested merely because files were committed. A successful CI/build result and a successful deployed API smoke test must be recorded separately. Do not move the branch into production until those checks pass.


## Centralized attendance redesign — active branch

The branch `feature/centralized-biometric-attendance` is the isolated redesign track. It does not replace or merge into `main`.

### First completed slice in this branch

- Admin-only attendance data management.
- Day-wise, month-wise and custom date-range preview.
- Admin-only deletion of completed attendance periods (maximum 366 days per operation).
- Current business date and future dates are protected from deletion.
- Deletion requires a reason and the exact confirmation phrase.
- A separate deletion log and application audit event are retained.
- Employee profiles, documents, leave requests, holidays and employee identity data are not affected by attendance cleanup.

### Still pending before centralized attendance can be claimed

- Final model and pretrained-weight licence review for commercial use.
- Measured face-identification quality on the actual operator phone and real lighting conditions.
- Liveness / presentation-attack controls and documented fallback.
- Owner/operator permission model and employee records without per-employee login.
- Employee photo/document enrollment and encrypted biometric-template lifecycle.
- QR credential generation, revocation and verification.
- Centralized attendance scanner and operator-location validation.
- Full API, privacy, backup/restore, mobile and production acceptance testing.

No automated facial recognition or biometric liveness feature is considered implemented until its model, licence, runtime and real-device tests are completed.


### Data purge boundary

The first admin purge removes attendance rows and event rows from D1 and retains a separate audit log. It does not yet remove R2 attendance-evidence objects referenced by the legacy selfie-based attendance workflow. Do not use this purge on production legacy evidence until linked R2-object cleanup and backup/restore tests have been implemented. The centralized design is intended not to create per-event selfie files.


## Employee self-service and centralized QR scanning — implementation slice

Implemented in this branch:
- Employee IDs can be generated automatically in the KW-0001 sequence.
- Employees retain individual accounts so they can view their own attendance, requests and monthly history.
- Attendance operator access is a separate admin-granted permission attached to an employee account.
- Admin can grant and revoke operator access.
- Admin can generate/rotate a unique employee QR credential; only its SHA-256 hash is stored in D1 and the previous badge is invalidated on rotation.
- Private profile photos are limited to 500 KB and stored in R2.
- Optional employee documents support PDF/JPEG/PNG/WebP up to 5 MB and are stored privately in R2 with metadata in D1.
- The operator scanner uses the browser BarcodeDetector API where supported, with a manual QR-value fallback.
- QR attendance validates the operator's device location server-side and records the operator identity and server timestamp.
- QR attendance does not store a new event photograph.
- Employee logins no longer expose self check-in/check-out actions.

Important limitations:
- This is QR identification, not biometric face recognition. A QR badge can be copied; the operator must visually confirm the employee.
- Native BarcodeDetector support varies by browser. Browsers without it must use the manual QR-value fallback or a later bundled scanner integration.
- The QR SVG generator is loaded from a pinned jsDelivr package URL; it does not send QR data to that CDN, but the browser needs internet access to load the generator.
- Facial identification and liveness/presentation-attack detection are not implemented or claimed.
- R2 profile/document upload and D1 metadata require the Cloudflare MEDIA and DB bindings and migration 0003 to be applied.
