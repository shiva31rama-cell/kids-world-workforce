# Implementation Status

This file describes the current source in `feature/centralized-biometric-attendance`. A source feature is not considered production-verified until its API, database, browser and physical-device tests pass.

## Implemented in source

| Area | Current implementation |
|---|---|
| Accounts | Admin and employee roles only; employee role assigned by server |
| Employee registration | Full name, email, phone, designation, joining date, fixed daily rate, initial password, profile photo, face consent and optional supporting document |
| Employee ID | Server-generated KW sequence; ID is a record label, not a login credential |
| Authentication | HTTP-only sessions, PBKDF2-SHA-256 password hashing, forced initial password change |
| Profile images/documents | Private R2 upload/read routes with type/signature and size validation |
| Face enrolment | Browser generates a face descriptor; D1 stores AES-GCM encrypted descriptor and consent metadata |
| Face attendance | Front/rear camera selection, browser live-frame processing, blink/anti-spoof/liveness signals, face descriptor match, 60-second one-use confirmation and Admin confirmation |
| Location | Fresh browser GPS fix, server-side accuracy and Haversine geofence checks |
| Attendance | One check-in and one check-out per employee per Asia/Kolkata date |
| QR/self-punch | Retired; employee self-punch returns 403, QR endpoints return 410, QR badge UI removed |
| Employee portal | Own profile, attendance, requests and monthly report |
| Requests | Leave and absence-explanation submission and Admin review |
| Holidays | Weekly off days and special holidays |
| Reports | Daily status and monthly employee-level summaries; rate excludes approved leave and approved excused absence |
| Trash | Soft-delete and restore employees/holidays; face templates and active account access are disabled on employee trashing |
| Attendance cleanup | Admin-only, date-range preview and deletion of D1 attendance rows/events for completed dates; separate deletion audit log |
| Activity | Recent application audit list and export of the recent log |

## Important limitations

- Browser-side liveness signals are not a security boundary. A modified client or direct API caller with an authorized Admin session may bypass them.
- The face model's matching thresholds have not been calibrated on a representative employee/device population.
- The library's liveness/anti-spoof models are not certified presentation-attack detection.
- GPS can be spoofed on compromised devices and validates the scanner device location, not the employee's physical location.
- No QR or employee self-punch fallback is offered.
- No standalone manager role or dashboard exists.
- The current Trash feature is reversible soft deletion, not permanent erasure.
- Attendance cleanup does not provide a complete D1/R2 backup or restore.
- Activity export covers the recent API result window (currently up to 250 events), not a full database backup.
- No full attendance correction workflow.
- No complete automated unit, integration or end-to-end test suite.
- No certified offline mode, multiple workplace support, overnight shifts, breaks, split shifts or full payroll calculation.

## Verification status

- GitHub Actions currently runs dependency installation, TypeScript project check, production build and ESLint.
- These checks do not prove face accuracy, anti-spoof resistance, GPS quality, camera compatibility, report correctness or production deployment.
- Real-device testing, API integration tests, database recovery tests and a documented pilot are still required.
- Do not use current biometric matching as the sole basis for payroll, discipline or access decisions.

## Required before a real employee pilot

1. Review and approve employee privacy notice, informed consent, retention and deletion policy.
2. Review the exact licence of the library and every model/weight used.
3. Build automated tests for authentication, role restrictions, attendance transitions, reports, GPS, leave, file access and face confirmation.
4. Test actual Android phones and browsers, including print, screen replay and recorded-video presentation attempts.
5. Verify employee photo privacy and D1/R2 deletion behaviour.
6. Add an attendance correction and recovery path.
7. Export and restore a test database and R2 objects.
8. Complete a limited pilot alongside the organization's existing attendance process.
