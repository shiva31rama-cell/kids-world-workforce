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
