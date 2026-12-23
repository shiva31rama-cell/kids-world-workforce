# Face-based attendance setup

## Scope

- One existing Admin role and the existing Admin workspace.
- No Manager role, Manager dashboard, branch-selection module or new workplace/geofence model.
- Only Admin accounts may use the central attendance scanner and face enrollment APIs.
- Employees keep their existing accounts for self-service views; they cannot submit attendance.
- Face match is the primary scanner method. The existing QR method remains as a fallback.

## How matching works

1. An Admin edits an employee and uploads a clear, front-facing JPEG, PNG or WebP profile photo (maximum 500 KB).
2. The Admin confirms that the employee has been informed and has agreed to face matching.
3. The browser runs the pinned Human 3.3.6 model against the selected reference photo and creates a 1,024-value descriptor.
4. The API encrypts that reference descriptor with AES-GCM and stores the ciphertext in D1. The original reference photo remains in the existing private R2 profile-photo storage.
5. At attendance time, the Admin opens the front camera. The browser processes the current video frame locally and sends only the temporary descriptor to the API over HTTPS. The live frame is not uploaded or stored by this feature.
6. The API compares the live descriptor with active enrolled employees. A result is proposed only when the best similarity is at least 0.62 and leads the next-best match by at least 0.06.
7. The API creates a hashed, one-use confirmation challenge that expires after 60 seconds. The Admin visually checks the displayed employee and confirms or rejects the result.
8. After confirmation, the API records the attendance day, event ID, employee ID/code/name, server timestamp, Admin actor, geofence distance and method/similarity metadata.

The similarity thresholds are initial safeguards, not calibrated accuracy guarantees. They must be tested with consenting staff on the actual camera devices and workplace lighting before operational reliance.

## Required Cloudflare secret

Generate a 32-byte encryption key in PowerShell:

```powershell
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$FACE_TEMPLATE_ENCRYPTION_KEY = [Convert]::ToBase64String($bytes)
$rng.Dispose()
$FACE_TEMPLATE_ENCRYPTION_KEY
```

Copy the generated value privately, then run:

```powershell
npx --yes wrangler@4 secret put FACE_TEMPLATE_ENCRYPTION_KEY --name kids-world-workforce
```

Paste the value only into Wrangler's secure prompt. Do not commit it, put it in `wrangler.jsonc`, or send it in chat. Keep a secure backup: encrypted face descriptors cannot be decrypted if this key is lost or changed.

## Database and deployment

From the project root, after checking out the updated feature branch:

```powershell
npx --yes wrangler@4 d1 migrations apply kids-world-workforce --remote
npx --yes wrangler@4 deploy --name kids-world-workforce
```

Migration `0005_face_attendance_templates.sql` adds the encrypted template and one-use challenge tables. The existing D1 database and R2 bucket are reused.

## Enrollment and attendance

- Open Employees → Edit for each existing employee.
- Re-upload the employee's reference profile photo and tick “Face matching consent confirmed”.
- Save; the employee list should show “Enrolled”.
- If the photo is changed without enrolling the new photo, the previous face template is removed.
- In Scanner, select Morning check-in or Afternoon check-out, choose Face match, open the front camera, identify the employee and confirm the displayed result.
- Use QR fallback when the face model or camera is unavailable or the match is inconclusive.

## Limitations and safeguards

- The browser downloads the pinned Human library and model weights from jsDelivr; the first use requires internet access. It does not call a paid face-recognition API.
- This implementation does not provide a validated presentation-attack/liveness guarantee. A matching score does not prove that the camera is seeing a live person. The Admin must visually confirm the person; do not treat a face score as the sole attendance authority.
- Keep the QR fallback available during pilot testing. Test false matches and false rejections with consenting staff under different lighting/camera conditions. Do not use this as the only basis for disciplinary or pay decisions.
- The live camera frame is not saved, but the encrypted reference descriptor is biometric data. Limit Admin access, obtain informed agreement, define a retention period, and remove the face template when consent is withdrawn or an employee is deactivated.
- The one-use token is stored only as a hash and expires after 60 seconds. Attendance is created only after Admin confirmation.
- Two people using the same Admin credentials will appear as the same Admin in the audit log. Separate attribution requires separate named accounts, which this requested design does not add.
