# Staging preview deployment

This procedure deploys only to the isolated Kids World staging Worker, D1 database and R2 bucket. It does not deploy production.

## Target resources

- Cloudflare profile: `kids-world`
- Account ID: `73edfd5554cc369fa61ad62377b67f66`
- Worker: `kids-world-workforce-staging`
- D1: `kids-world-workforce-staging` (`069d3715-373d-4cf1-8ca1-6b8c1ff534bf`)
- R2: `kids-world-workforce-staging-media`
- Preview URL: https://kids-world-workforce-staging.baby-center.workers.dev/

The root `wrangler.jsonc` is intentionally the production configuration. For all preview operations use `wrangler.staging.jsonc` or the dedicated `*:staging` scripts. Do not remove the explicit config or substitute the production database/bucket names.

## 1. Use a clean checkout

To avoid disturbing existing local work or stashes, clone the reviewed feature branch into a separate folder:

```powershell
git clone --branch feature/workforce-requirements-implementation https://github.com/shiva31rama-cell/kids-world-workforce.git kids-world-workforce-staging-preview
cd kids-world-workforce-staging-preview
pnpm install --frozen-lockfile
```

Confirm the branch and config before running remote commands:

```powershell
git status --short --branch
Get-Content .\wrangler.staging.jsonc
pnpm db:status:staging
```

## 2. Back up staging before schema changes

Create a D1 export before applying any pending migrations. Keep the export outside Git and verify that the file exists and is non-empty:

```powershell
New-Item -ItemType Directory -Force .\backups | Out-Null
pnpm exec wrangler d1 export kids-world-workforce-staging --remote --output .\backups\staging-before-0011-0015.sql --config wrangler.staging.jsonc --profile kids-world
Get-Item .\backups\staging-before-0011-0015.sql
```

Also confirm whether the staging R2 bucket contains employee images, face references, documents or evidence that must be retained. Preserve those objects and their keys using the organisation's approved R2 backup process. Do not empty or recreate the bucket.

## 3. Configure the new TOTP encryption secret

The existing `FACE_TEMPLATE_ENCRYPTION_KEY` must remain unchanged. Do not reuse it for TOTP.

Generate a separate random 32-byte key locally:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Store the value in the organisation's password manager, then upload it directly to the staging Worker (Wrangler prompts for the value):

```powershell
pnpm exec wrangler secret put AUTH_TOTP_ENCRYPTION_KEY --config wrangler.staging.jsonc --profile kids-world
pnpm exec wrangler secret list --config wrangler.staging.jsonc --profile kids-world
```

The secret list must include `AUTH_TOTP_ENCRYPTION_KEY`, `FACE_TEMPLATE_ENCRYPTION_KEY` and `BOOTSTRAP_SECRET`. Secret values cannot be recovered from Wrangler; do not paste them into Git, chat, terminal logs or screenshots. If the bootstrap value is not available to the owner, replace it with a newly generated strong value and use that same value in the first-owner setup flow.

## 4. Apply migrations to staging only

Review the migration list and confirm the target database name is `kids-world-workforce-staging`:

```powershell
pnpm db:status:staging
pnpm db:migrate:staging
pnpm db:status:staging
```

The latest feature code expects migrations through `0015_operator_accounts_totp.sql`. Do not deploy the new Worker against a database that is still missing these schema changes.

## 5. Build and deploy the staging Worker

```powershell
pnpm deploy:staging
```

This command explicitly uses `wrangler.staging.jsonc` and the `kids-world` account profile. Do not run the production `pnpm deploy` command for this preview.

## 6. Verify the application

Open:

https://kids-world-workforce-staging.baby-center.workers.dev/

Then check the API:

```powershell
Invoke-RestMethod https://kids-world-workforce-staging.baby-center.workers.dev/api/health
Invoke-RestMethod https://kids-world-workforce-staging.baby-center.workers.dev/api/setup/status
```

Complete first-owner bootstrap and mandatory TOTP enrollment. Then test both branch workspaces, Admin portal, employee portal, dedicated operator creation, operator TOTP setup, camera/GPS permission, one complete check-in/check-out cycle, multiple cycles, and branch access restrictions using test records only.

## Important

- This is a staging preview, not approval to replace the live attendance register.
- Keep production D1, R2 and Worker untouched.
- Do not enrol real employees or store real identity documents in staging.
- Face-match and liveness thresholds remain provisional; retain operator visual confirmation.
- The browser scanner must remain in the foreground.
