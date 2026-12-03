# Kids World Attendance — Client Prerequisites

This checklist records the business decisions and information required before the system can be configured for real employees. Do not send passwords, OTPs, API keys, government identity numbers, or private employee photographs through GitHub or chat.

## 1. Business and owner details

- [ ] Confirm the business display name (default: Kids World).
- [ ] Confirm the legal business name for invoices and privacy notices, if different.
- [ ] Provide the owner's name and a business-controlled email address.
- [ ] Nominate at least one backup administrator.
- [ ] Decide who owns the Cloudflare account, domain, billing and recovery email.
- [ ] Confirm the business time zone (default: Asia/Kolkata).

## 2. Shop location and attendance boundary

The owner or an authorized manager must be physically present at the shop to configure the location.

- [ ] Full shop address and a map pin.
- [ ] Confirm latitude and longitude from the exact shop entrance/attendance point.
- [ ] Choose the geofence radius (initial default: 100 metres; confirm after on-site GPS tests).
- [ ] Choose maximum acceptable GPS accuracy (initial default: 35 metres; test on employee devices).
- [ ] Decide what staff should do when GPS is unavailable or accuracy is insufficient.
- [ ] Decide whether employees must be physically inside the geofence for both check-in and check-out.
- [ ] Confirm the device/browser location-permission instructions.

GPS is an estimate and can be spoofed on compromised devices. A location result is a control signal, not proof that a particular person was physically present.

## 3. Work schedule and attendance rules

- [ ] Normal opening/shift start time.
- [ ] Shift end time, if used for reporting.
- [ ] Late grace period (initial default: 10 minutes).
- [ ] Weekly holidays (initial default: Sunday).
- [ ] Special holidays and store closures.
- [ ] Whether staff work different shifts or rotating schedules.
- [ ] Rules for overnight shifts, split shifts and cross-midnight punches.
- [ ] Missed punch correction process and who can approve it.
- [ ] Whether overtime, breaks, half-days or early departures need to be tracked.
- [ ] How to treat a day with an approved leave request.
- [ ] Whether employees can submit an absence explanation for a date that has already passed.

The current first release uses one attendance day per employee per Asia/Kolkata date and supports one check-in and one check-out. Rotating/overnight/multiple shifts, overtime, breaks and half-day rules require additional design if Kids World needs them.

## 4. Employee roster and account setup

The administrator must provide the roster securely, not in a public repository.

For each employee:

- Employee code (unique and stable).
- Full name as used in business records.
- Business email address (required for current login implementation).
- Mobile number (optional in the current implementation).
- Designation.
- Joining date.
- Active/inactive status.

The owner creates individual initial passwords within the admin application and gives them to employees through a secure channel. Employees must change the initial password at first login. Never commit a roster or password list to GitHub.

## 5. Evidence, privacy and retention decisions

The current release stores a selfie as attendance evidence and can store a supporting image for an absence/leave request. It does not perform automated face identity matching or liveness detection.

Before using actual employee information:

- [ ] Obtain legal/privacy review of the proposed employee-data processing.
- [ ] Prepare an employee-facing privacy notice explaining purposes, data fields, access, retention and contact/rights process.
- [ ] Decide the retention period for attendance photos and absence evidence.
- [ ] Decide who may view employee images and location records.
- [ ] Decide the process for employee account closure and data retention/deletion.
- [ ] Decide what happens if an employee declines camera or location permission.
- [ ] Confirm whether selfie evidence alone is acceptable or whether a separate biometric verification solution is required.
- [ ] If automated facial recognition or liveness is required, obtain a separate technical, privacy and security assessment before selecting a vendor/model.

Do not use sample, scraped or unrelated people's face images to enroll employees. Do not represent camera capture as face matching or liveness.

## 6. Devices and connectivity

- [ ] List the Android phone models/browser versions used by staff.
- [ ] Confirm each device has a working front camera and location services.
- [ ] Test the shop's GPS signal indoors and at the entrance.
- [ ] Confirm employees have internet access when punching attendance.
- [ ] Decide the manual fallback process for power/network/device failure.
- [ ] Confirm if shared devices are allowed or every employee uses their own phone.

The current web app does not promise offline attendance creation or background geofence monitoring. Those require a separate, carefully audited workflow.

## 7. Reports and approvals

- [ ] Confirm the monthly report columns and attendance definitions.
- [ ] Confirm whether the owner needs daily, monthly or employee-wise exports.
- [ ] Confirm if late arrivals, early departures and overtime must appear.
- [ ] Confirm who approves leave/absence requests and how quickly.
- [ ] Confirm whether the owner needs an email or push notification for new requests.

## 8. Cloudflare account setup

The business owner should own the production account and invite the developer with least-privilege access.

- [ ] Create a D1 database named kids-world-workforce.
- [ ] Create a private R2 bucket named kids-world-workforce-media.
- [ ] Add the D1 binding as DB.
- [ ] Add the R2 binding as MEDIA.
- [ ] Replace the D1 placeholder ID in wrangler.jsonc with the real database ID.
- [ ] Configure a strong one-time BOOTSTRAP_SECRET using Worker Secrets.
- [ ] Configure domain and HTTPS.
- [ ] Configure backups/export and a recovery procedure.
- [ ] Configure usage monitoring and billing alerts if/when a paid plan is enabled.

The Free plan has quotas and does not provide an unlimited production service-level guarantee. Test actual request CPU, password-hashing performance, database usage and image storage before real onboarding.

## 9. Acceptance testing before live use

- [ ] Owner account created successfully.
- [ ] Employee account created and forced to change initial password.
- [ ] Employee cannot access another employee's records.
- [ ] Employee cannot call administrator endpoints.
- [ ] Check-in blocked if shop coordinates are not configured.
- [ ] Check-in blocked outside the geofence.
- [ ] Boundary-overlap/poor-accuracy location is rejected for retry.
- [ ] Duplicate check-in is blocked.
- [ ] Check-out requires a prior check-in and is not duplicated.
- [ ] Evidence images are private and role-protected.
- [ ] Leave request can be submitted away from the shop.
- [ ] Only administrators can approve/reject requests.
- [ ] Holidays and weekly holidays produce correct test reports.
- [ ] Excel exports match manually calculated test cases.
- [ ] 320px, 360px, 390px, 412px, tablet and desktop layouts are verified.
- [ ] Backup and restore procedure is successfully tested.

## Defaults that must be confirmed

The defaults in the application are starting values only: one shop, Asia/Kolkata, 100-metre radius, 35-metre maximum GPS accuracy, 09:00 shift start, 10-minute late grace and Sunday weekly holiday. Do not treat them as the owner's approved policy until confirmed.
