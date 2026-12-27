# Attendance Operator and Authenticator Setup

This runbook applies only after migrations 0014 and 0015 and the matching Worker code have passed CI, been reviewed and been deployed together. Do not use it against the older staging Worker version.

## Account model

- Owner/Admin login ID: `KW-ADMIN-001`.
- Dedicated scanner account: one active `KW-ATT-001` account. It is not an employee record and has no employee profile.
- Employee login IDs: `KW-B1-001` … `KW-B1-999` and `KW-B2-001` … `KW-B2-999`.
- Employee personal email is optional. Login uses the branch-coded ID and password.
- The operator is restricted to the central face scanner, branch-authorized employee reference photos, attendance confirmation receipts, password change, and authenticator setup. Employee, payroll, reporting, settings and administration routes are blocked.

## Deployment prerequisites

1. Export a fresh remote D1 backup immediately before migrations 0014 and 0015.
2. Verify the R2 object inventory/backup and preserve the existing `FACE_TEMPLATE_ENCRYPTION_KEY`. Loss of this key can make encrypted face templates unreadable.
3. Generate a separate random 32-byte encryption key for TOTP. Store it in the organization's password manager / secure key vault and configure it as Worker secret `AUTH_TOTP_ENCRYPTION_KEY`. Do not reuse the face-template key.
4. Apply D1 migrations 0014 and 0015 in order.
5. Deploy the Worker code from the same reviewed commit immediately after the migrations.
6. Verify health, migration status and owner login before creating the operator.

## TOTP enrollment

- Admin and Attendance Operator accounts must enroll TOTP before any normal application route is available.
- The UI supports manual setup in Aegis Authenticator or Microsoft Authenticator. No Google account or Google Sign-In is involved.
- Scan/enter the manual secret shown during setup. Verify a current six-digit code to enable TOTP.
- Login requires password and current six-digit code after enrollment. Codes accept a small clock-drift window; keep the phone clock set automatically.
- TOTP shared secrets are encrypted with AES-GCM and user-specific authenticated additional data in D1. Keep `AUTH_TOTP_ENCRYPTION_KEY` backed up securely and unchanged. Losing this key without a controlled re-enrollment/recovery procedure will prevent verification.

## Create the attendance operator

1. Sign in as Admin using `KW-ADMIN-001` and TOTP.
2. Open Settings → Dedicated attendance operator.
3. Create the operator, select Branch 1 and/or Branch 2, and securely hand over the one-time temporary password.
4. The operator signs in using `KW-ATT-001`, changes the temporary password, then enrolls their own authenticator.
5. Test scanning with a consenting test employee in each authorized branch. Confirm the saved cycle, event and audit receipt before live use.
6. Revoke the operator in the same Settings panel if access is no longer required; revocation disables the account and clears sessions.

## Recovery and backup

- There is no email-based self-service password reset because employees/operators do not rely on personal mailboxes. The current application does not yet provide a complete Admin UI workflow for resetting an existing employee/operator password or recovering an already-enrolled Admin/Operator TOTP account. Do not assume that recovery workflow is implemented. Until it is built and tested, account recovery requires a separately approved support procedure; do not edit password hashes, encrypted TOTP columns or replace encryption keys manually.
- Before destructive migrations, restore tests or key rotation, verify a restorable D1 export, R2 object backup, `FACE_TEMPLATE_ENCRYPTION_KEY` backup and `AUTH_TOTP_ENCRYPTION_KEY` backup.
- Run restore drills against staging. Never use the production dataset to experiment with recovery.

## Current limitations

- The merged feature code passed the pull-request CI checks, but the new staging deployment path has not yet been run. The staging Worker and database still require backup, TOTP key configuration, migrations through 0015, deployment and real-device acceptance testing.
- Face matching and liveness thresholds remain provisional. Keep operator visual confirmation enabled; do not treat a face match as certified anti-spoofing or as the sole basis for payroll or discipline.
- The browser scanner must remain in the foreground. Background camera/GPS operation requires a separate native Android application.
