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
| Face enrolment | Admin enrolls the front profile photo plus 2–4 additional left/right/other views. Each image is quality-checked in the browser; the additional reference images are uploaded to private R2, while the front and each view descriptor are encrypted separately with AES-GCM in D1. Consent is recorded. Attendance requires a complete front/left/right set. |
| Face attendance | Front/rear camera selection, face-only Human 3.3.6 model warmup, browser model caching, 720px live-frame preprocessing, face framing/size/brightness/blur gates, two completed blinks, two consecutive Human anti-spoof/liveness samples and face descriptor matching. A separately pinned MiniFASNet-V2 ONNX model now runs asynchronously on one captured frame as a shadow-only diagnostic and displays live/print/replay class scores; it never replaces the Human identity descriptor or gates attendance. Continuous mode waits for the employee to leave the frame before accepting the next person. A bounded in-memory queue runs up to two authenticated server match/confirm jobs concurrently; the server identifies across all enrolled employees, infers check-in/check-out from that employee's daily record, automatically saves a unique match, and the scanner reads the receipt back from D1. A single-scan operator-review path remains. Face, GPS and server timings remain diagnostic values. |
| Location | One high-accuracy browser GPS watch runs during the visible continuous session. Each face capture uses the freshest acceptable fix no older than 45 seconds, avoiding a new GPS search for every employee. The Worker independently enforces its 60-second age limit, configured accuracy and Haversine geofence. A missing/poor fix prevents that job from being marked. |
| Attendance | One check-in and one check-out per employee per Asia/Kolkata date; after a successful write, scanner reads the event and matching Admin audit row back from D1 and displays record/event IDs |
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
- The face model's matching thresholds and image-quality heuristics have not been calibrated on a representative employee/device population. The descriptor space remains `human-3.3.6-faceres-720-v1`; front, left and right descriptors remain 1024 values and are stored separately. The server scores the mean of the two strongest distinct-view similarities, but the threshold and top-candidate margin remain provisional.
- The library's liveness/anti-spoof models are not certified presentation-attack detection. Pre-warming and caching improve responsiveness only; they do not strengthen the security level of those models.
- Continuous mode is an in-memory browser queue, not a durable Cloudflare Queue. The browser keeps up to two server jobs active, limits the pending workload, and pauses camera capture when the tab is hidden. Page close/reload can interrupt work that has not been submitted. There is no durable retry queue or guaranteed background processing.
- A normal browser page cannot continue camera capture/GPS while the user switches to another application or backgrounds/closes the browser. The screen wake lock only prevents screen dimming while the page remains visible. Always-on background scanning requires a native Android app with a correctly implemented foreground service.
- Raw live frames are processed in browser memory and never uploaded to the server. A small cropped JPEG preview is retained in page memory while a job is processed; successful attendance releases it automatically. Unidentified or failed jobs retain the crop locally for Admin review until it is discarded or the page closes. The Worker receives only the live face descriptor and GPS data. No review crop is persisted to D1 or R2.
- Continuous mode auto-saves a unique match after the backend returns a one-use challenge; this removes the per-person operator confirmation step. The current similarity thresholds are still uncalibrated. This mode is not approved for unsupervised payroll or disciplinary use until an onsite pilot measures false accepts/rejects and confirms the operator's exception workflow.
- The 100 employee / 10 minute target has not been benchmarked. Camera capture is sequential; two backend jobs are processed concurrently. Actual throughput depends on phone inference latency, GPS acquisition, how quickly employees move through the frame and network/server response times.
- The database receipt proves that the API can read back the saved attendance event and its audit row. It does not prove that the camera feed was genuine or that GPS cannot be spoofed.
- GPS can be spoofed on compromised devices and validates the scanner device location, not the employee's physical location.
- No QR or employee self-punch fallback is offered.
- No standalone manager role or dashboard exists.
- The current Trash feature is reversible soft deletion, not permanent erasure.
- Attendance cleanup does not provide a complete D1/R2 backup or restore.
- Activity export covers the recent API result window (currently up to 250 events), not a full database backup.
- No full attendance correction workflow.
- No complete automated unit, integration or end-to-end test suite.
- No certified offline mode, multiple workplace support, overnight shifts, breaks, split shifts or full payroll calculation.

## Biometric model integration status

- The identity model remains Human 3.3.6 (`human-3.3.6-faceres-720-v1`) because existing employee templates are 1024-value Human descriptors. MiniFASNet-V2 is integrated as a separate, pinned shadow-only anti-spoof diagnostic; its scores are shown for research and do not alter attendance. No identity embedding space has been changed.
- InsightFace source code is MIT, while published pretrained model packs are non-commercial research only unless separately licensed. DeepFace is an MIT framework, but wrapped recognition/detector models carry their own licences. Silent-Face-Anti-Spoofing source is Apache 2.0; each converted ONNX artifact still requires provenance, checksum, preprocessing and target-device validation.
- MiniFASNet-V2 artifact revision, checksum, preprocessing, data path and licence caveats are documented in [BIOMETRIC-MODEL-DECISION.md](BIOMETRIC-MODEL-DECISION.md). The adapter's public model artifact is downloaded and checksum-verified; the live frame remains on-device. Do not promote it to a pass/fail attendance rule without independent evaluation.

## Verification status

- GitHub Actions currently runs dependency installation, TypeScript project check, production build and ESLint.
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
