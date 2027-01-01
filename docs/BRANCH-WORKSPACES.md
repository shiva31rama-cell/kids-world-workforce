# Two-branch workspaces

The app remains one React application, one Cloudflare Worker deployment, one D1 database and one private R2 bucket. Branch separation is enforced with branch IDs in the database and on Worker queries; it is not just a client-side filter.

## Branch behavior

- The initial branches are **Branch 1** and **Branch 2**.
- Admins switch the active workspace in the top bar. The choice is remembered in the current browser.
- Employee accounts do not get a branch switcher. The Worker determines their branch from the employee record and rejects operational requests when no branch has been assigned.
- Employee registration requires an assigned branch. Admins can change the branch from the employee edit form.
- New attendance events, absence requests, holidays, settings, activity records and cleanup logs are stored against the active branch.
- Attendance rows and events keep the branch where they were recorded. Monthly reports and attendance views use the employee's branch history so a later transfer does not rewrite the older branch's records.
- Employee profile photos, face references and supporting documents remain attached to the employee record and follow the employee's current assignment. Branch-specific access is checked by the Worker.
- Branch holidays are stored independently. Existing legacy holidays are copied into both branch calendars during migration.

## Existing data and first-time assignment

Migration `0009_two_branch_workspaces.sql` adds the branch structure and nullable branch ownership columns. It intentionally does **not** guess which branch owns existing employee data.

After applying the migration:

1. Open the admin workspace and choose the correct branch from the top bar.
2. Open **Employees**.
3. Review the **Employees awaiting branch assignment** list.
4. For each employee, confirm their actual branch and choose **Assign here** while that branch is active.

On an employee's first assignment, existing attendance days, attendance events and absence requests with no branch are linked to the selected branch. A branch-history record is created. On later transfers, old branch-owned attendance and requests remain where they were recorded; new activity follows the new assignment.

Do not bulk-assign legacy employees without checking the business records first. An incorrect first assignment will also assign their unassigned historical records to that branch.

## Branch settings and location safety

- Branch 1 inherits the current store settings, including its existing GPS coordinates.
- Branch 2 inherits non-location settings but deliberately starts with **no GPS coordinates**. This prevents Branch 2 from accidentally validating attendance against Branch 1's location.
- Before using Branch 2 attendance, switch to Branch 2, open **Settings**, and save Branch 2's real latitude, longitude and geofence configuration.
- Shop name, shift start, late grace period, weekly holidays and GPS/geofence settings are stored separately per branch.
- Existing holidays are copied into both branch calendars; later edits in one branch do not change the other branch.

## Migration and release sequence

The migration is committed to the feature branch but is not automatically applied to production by this code change. Before release:

1. Back up the production D1 database and review the migration.
2. Verify that the production D1 environment has the expected migration history.
3. Apply migrations to the intended D1 environment with the project's pinned Wrangler version.
4. Configure and verify Branch 2's real GPS location in the admin Settings screen.
5. Assign each existing employee to the correct branch.
6. Run the acceptance checklist below in a staging/test environment before enabling live attendance.

Do not reset or recreate the D1 database or the R2 bucket as part of this rollout.

## Acceptance checklist

- An employee registered in Branch 1 appears only in Branch 1's employee directory; the same applies to Branch 2.
- A non-admin employee cannot switch the branch request header to view the other branch's attendance, reports, requests or files.
- The admin can switch between both workspaces, and each dashboard, directory, scanner, attendance register, requests, holidays, reports, Trash, activity and settings screen loads only that branch's operational records.
- Face matching in Branch 1 does not consider Branch 2 employees, and vice versa. Attendance confirmation rejects a challenge created for another branch.
- A Branch 1 employee transferred to Branch 2 disappears from the current Branch 1 directory and appears in Branch 2. Old attendance remains in Branch 1's historical views/reports; new attendance is recorded in Branch 2.
- Adding or deleting a holiday in one branch does not change the other branch's calendar.
- Attendance cleanup in one branch cannot delete the other branch's rows.
- Branch 2 attendance is blocked until its own real GPS coordinates are configured.
- Recheck profile/document/face-reference viewing after an employee transfer.
