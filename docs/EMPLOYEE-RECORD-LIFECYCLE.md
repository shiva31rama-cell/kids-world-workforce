# Employee record lifecycle

## Employee status

The Admin can edit every employee that is not in Trash and select:
- **Active**: the linked employee login is enabled and existing sessions are revoked when the status changes. Active employees are eligible for the central attendance scanner.
- **Inactive**: the linked login is disabled, existing sessions and legacy operator grants are revoked, and the employee is excluded from active attendance and monthly-report rosters.

The API validates status as exactly `active` or `inactive`; the browser cannot set an arbitrary status. An edit of an unchanged status still synchronises `users.is_active` with `employees.status`, which repairs older records whose two fields drifted apart. An Admin can still update the profile photo of an Inactive employee, but cannot enrol face samples until setting the employee Active.

## Trash

Move to Trash is available for Active and Inactive employees. It preserves `employees.status`, sets `deleted_at` and `deleted_by`, disables the linked account, removes active sessions, revokes legacy operator and QR access, deletes face templates and scan challenges, and retains attendance history, leave requests, documents and profile media so restoration remains possible.

Restore preserves the status that is stored on the employee row. Older records moved to Trash by the previous implementation were forced to `inactive`; they restore as Inactive and can be set to Active in Edit. Face enrollment is not restored, because the biometric template was removed when the employee entered Trash; it must be enrolled again with the employee's consent before the face scanner can match them.

## Permanent employee deletion

Only an employee already in Trash can be permanently deleted. The Admin must type the exact employee ID, provide a reason of at least 12 characters, and confirm the irreversible action.

The server collects and deletes all linked R2 objects referenced by the employee profile, supporting documents, request evidence, daily attendance evidence and attendance-event evidence. It also enumerates the employee-scoped `profiles/`, `employee-documents/`, `requests/` and `attendance/` R2 prefixes, so old profile photos replaced during earlier edits and other orphaned employee media are not left behind. It then removes the linked D1 employee data: face templates, face-scan challenges, QR credentials, employee documents, absence requests, attendance-day records and attendance-event records, followed by the employee row.

The linked `users` row is **anonymised and disabled rather than physically removed**. Historical rows in `attendance_events`, `audit_events`, `attendance_data_deletion_logs`, holiday attribution and other tables hold foreign keys to user IDs. The anonymised row has its `employee_id` cleared, a random non-routable email, a generic display name, a new random password hash, inactive status and no sessions. This preserves referential integrity while removing the original login identity and preventing sign-in. Historical actor names and audit metadata associated with that account are redacted; request review attribution and free-text review notes made by that account are cleared.

Existing employee audit entries that can identify the deleted employee are cleared. A new minimal `employee_permanent_deletion` audit entry is written with the Admin actor, a reason and deletion counts, but not the employee's name or email. The audit entry uses the former employee UUID as its entity reference.

If R2 storage is unavailable or a file deletion fails, the employee remains in Trash and the API reports the failure; the Admin can retry. R2 object deletion and D1 transactions are separate services, so if R2 cleanup succeeds but the later D1 transaction fails, the employee record remains in Trash but one or more referenced files may already be gone. Retrying is idempotent for those object keys.

## Permanent holiday deletion

Only holidays already in Trash can be permanently deleted. The Admin must type `DELETE HOLIDAY` and provide an audit reason. The holiday row is deleted and a deletion audit entry is retained.

## Safety and retention

Permanent deletion is not a substitute for an organisation's retention policy. Before purging employee attendance, wage-related source records, absence requests or documents, confirm that the business is permitted to erase them. This operation does not remove Cloudflare backups or Time Travel snapshots; platform retention and recovery windows are separate from application-level deletion.

No D1 schema migration is required for these lifecycle changes.
