# Cloudflare Free-tier operations and performance plan

**Last checked:** 27 December 2026  
**Deployment model:** one static React app, one Cloudflare Worker, one D1 database, one private R2 bucket, two branch workspaces.  
**Important:** this document is an operating plan, not a capacity guarantee or Cloudflare service-level agreement.

## Published Free-tier limits

The published Cloudflare Workers Free plan currently lists:

- 100,000 Worker requests per day.
- 10 ms CPU time per HTTP request.
- 128 MB memory per Worker invocation.
- 50 subrequests per request.

D1 Workers Free currently lists:

- 5 million rows read per day.
- 100,000 rows written per day.
- 500 MB maximum size for one database and 5 GB total D1 storage per account.
- 7 days of Time Travel.
- 1,000 SQL queries per Worker invocation.

R2 Standard Free currently lists:

- 10 GB-month storage.
- 1 million Class A operations per month.
- 10 million Class B operations per month.
- No egress charge.

R2's free allowance applies to Standard storage; Infrequent Access is not included in the free allowance. Published quotas and plan details can change. Re-check Cloudflare's current official documentation before a production launch.

Official references:
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- D1 limits: https://developers.cloudflare.com/d1/platform/limits/
- D1 pricing: https://developers.cloudflare.com/d1/platform/pricing/
- R2 pricing: https://developers.cloudflare.com/r2/pricing/

## Product behavior under Free-tier constraints

### Requests and polling

- The Admin Overview refreshes automatically every 3 minutes while visible. Switching away from the tab stops visible refreshes; returning to the tab refreshes the data. A manual Refresh action remains available.
- Do not add short-interval polling for dashboards, GPS, camera frames or face inference.
- Camera inference and GPS capture stay in the browser. The Worker receives the live descriptor and fresh location evidence, not a stream of camera frames.
- Background attendance is disabled. A browser page cannot reliably run a camera/GPS attendance session while backgrounded. A native Android foreground-service app is a separate project and has its own lifecycle/security requirements.

### D1 query and write budget

- Keep all operational queries branch-scoped and use indexed branch/date/status columns.
- Avoid N+1 query patterns. Fetch a branch's daily roster and required attendance rows in bounded queries.
- Use D1 batches for related attendance, event and audit writes.
- Keep audit history bounded for screens and exports; exports are not a backup.
- Do not run full-table scans or unbounded history exports in interactive requests.
- Keep face scan challenges short-lived and delete/expire old challenge rows with a bounded cleanup process.
- Inspect D1 row-read/write metrics in the Cloudflare dashboard. Rows scanned count toward reads even when only a few rows are returned.

### Request deadlines and bounded background work

- Browser API reads have a 20-second deadline, ordinary writes 35 seconds, and uploads 90 seconds. A timed-out write is an **unknown outcome**, not proof that the server did not commit. The UI message tells the operator to check the register before repeating.
- Ordinary writes are not automatically retried. The face-confirm route may retry the same one-use confirmation token because the server stores a unique challenge idempotency key and can return the original event.
- Per face-match request, descriptor decryption is limited to 12 concurrent operations. This bounds Promise fan-out, but the total work still grows with all enrolled employees and must be benchmarked on the actual Free Worker.
- Expired/used face challenges are pruned in batches of at most 25 when a new match is issued; do not assume the table is cleared in one request.
- R2 cleanup processes at most 10 queued objects in one request. Older backlog may take multiple Admin visits/maintenance passes to complete; check the pending count rather than reporting that cleanup is finished prematurely.
- A browser deadline cannot terminate server-side work already accepted by Cloudflare. Always use idempotent server operations and refresh/read back state after an uncertain write.

### Worker CPU and memory

- Face matching is server-side only for descriptor comparison and encrypted-template decryption; the camera model runs in the browser.
- The Worker caches only a non-extractable AES-GCM CryptoKey per isolate. It does not cache plaintext descriptors.
- Avoid unbounded Promise fan-out, reading whole R2 prefixes in an interactive request, large in-memory exports or long synchronous loops.
- The full branch face-template scan must be benchmarked with the intended employee population on the actual Free Worker. A passing local test does not measure the production 10 ms CPU limit.
- Password derivation, image metadata processing and every D1 query path must be profiled on the deployed Worker. Do not weaken password hashing or biometric checks blindly to fit a CPU budget; measure first and choose a secure compatible design.

### R2 object storage

- Profile images are compressed in the browser before upload. Face references and supporting documents are private objects, not public URLs.
- Keep uploads bounded by their per-purpose size limits. Do not upload live attendance frames.
- Employee Trash writes cleanup jobs to D1 before attempting R2 deletion. Failed R2 deletes remain queued and retry in small batches when Admin opens Trash.
- Permanent employee purge is allowed only after the employee is in Trash and the Admin confirms the action. The current inventory step is bounded to 200 objects per employee; larger inventories are rejected before D1 mutation for controlled manual review.
- Review storage growth, Class A and Class B usage monthly. Define an approved retention period for identity documents, face references, request evidence and attendance data before onboarding real employees.

## Graceful degradation requirements

The app should never silently fabricate evidence or claim a failed action succeeded.

- If an API call times out after a write, show an uncertain-result message and instruct the operator to refresh/check the register before repeating. Face confirmation retries must reuse the same one-use challenge.
- If camera or model initialization fails, preserve the register and use the audited manual fallback only after checking the business's paper register. The manual event is labelled Manual and has NULL GPS fields.
- If GPS is unavailable or outside the geofence, face/GPS attendance is blocked. Do not silently widen the radius or claim the device is inside the premises.
- If R2 is unavailable, do not claim a document/photo upload succeeded. If cleanup fails after Trash, retain and retry the D1 outbox job.
- If a Cloudflare quota is exhausted or a Worker/D1 request is rejected, show a clear recoverable error and preserve existing database records. Do not deploy automatic unbounded retries.

## Operational monitoring and monthly review

Before and during the employee pilot, inspect:

1. Workers request count, CPU time and error rate; look for 10 ms CPU limit failures.
2. D1 row reads/writes, query latency, database storage and Time Travel status.
3. R2 storage, Class A operations and Class B operations.
4. Browser model-load time, camera start time, face inference time, GPS acquisition time, Worker match time, confirmation time and read-back receipt time.
5. Daily manual fallback count and reason. A rising count means scanner, camera, GPS or training issues need investigation.

Start with one branch and a small consented test cohort. Increase the cohort only after the measured latency, false-match/false-reject and error rates are acceptable. Run alongside the existing attendance register until the owner accepts the pilot.

## What Free tier cannot promise

- Unlimited traffic, compute, database reads/writes or storage.
- Uninterrupted service if account quotas are exhausted.
- A business uptime SLA on the Free plan.
- Always-on/background browser attendance.
- Certified biometric anti-spoofing, trusted GPS or zero false matches.
- A full statutory Indian payroll system.

For a business-critical attendance system, retain the manual register and a documented recovery procedure even after production release. Consider upgrading only when measured usage or service requirements exceed the Free-tier envelope.
