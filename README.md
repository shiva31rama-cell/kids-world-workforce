# Kids World Workforce

A production-oriented employee attendance and workforce management web application. The implementation is on the separate branch `feature/production-attendance-implementation`; the existing demo on `main` is preserved.

## Stack

- React 19, TypeScript, Vite, Tailwind CSS and shadcn/Radix UI
- Nitro 3 server routes on Cloudflare Workers
- Cloudflare D1 for workforce records
- Cloudflare R2 for private image evidence
- Server-managed HTTP-only sessions and PBKDF2-SHA-256 password hashing
- Browser camera and geolocation APIs
- Server-side Haversine geofence validation
- SheetJS XLSX reports

## Important limitations

This implementation captures a selfie as attendance evidence and validates reported device coordinates against the configured shop geofence. It does **not** implement automated face identity matching or liveness detection. GPS is not tamper-proof on compromised devices. This is not production-verified until the Cloudflare bindings, migrations, build, security and device tests have passed.

The current attendance model supports one check-in and one check-out per employee per Asia/Kolkata business date. Overnight/split shifts, breaks, overtime, half-days, multiple branches, offline attendance and background geofence monitoring are not included.

## Requirements

- Node.js 22.22 or newer
- pnpm 10
- Cloudflare account with Workers, D1 and R2 access
- HTTPS origin for camera and geolocation permissions

## Local development

1. Install: `pnpm install`
2. Copy `.dev.vars.example` to `.dev.vars`.
3. Set a random `BOOTSTRAP_SECRET` in `.dev.vars` (never commit the real file).
4. Apply local schema: `pnpm db:migrate:local`
5. Run: `pnpm dev`

## Cloudflare setup

Create a D1 database:

```bash
pnpm dlx wrangler d1 create kids-world-workforce
```

Create the private R2 bucket:

```bash
pnpm dlx wrangler r2 bucket create kids-world-workforce-media
```

Replace `REPLACE_WITH_D1_DATABASE_ID` in `wrangler.jsonc` with the real D1 ID. Keep the bindings named `DB` and `MEDIA`.

Apply the production migration only after verifying the target account/database:

```bash
pnpm db:migrate:remote
pnpm dlx wrangler secret put BOOTSTRAP_SECRET
```

Open the deployed HTTPS site and use **First-time owner setup**. After successfully creating the first owner, delete the one-time secret:

```bash
pnpm dlx wrangler secret delete BOOTSTRAP_SECRET
```

The bootstrap endpoint will not create another administrator after the first one exists.

## Build and deploy

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm lint
pnpm dlx wrangler deploy
```

Do not deploy until the D1 ID, R2 bucket, migrations, secrets, Worker configuration and build output are verified.

## Customer prerequisites

Read [docs/CLIENT-PREREQUISITES.md](docs/CLIENT-PREREQUISITES.md) before onboarding. The owner must confirm shop coordinates, geofence radius/accuracy, shift rules, holidays, employee roster, privacy notice, image retention and fallback processes.

See [docs/IMPLEMENTATION-STATUS.md](docs/IMPLEMENTATION-STATUS.md) for implemented source features and remaining production checks. Never commit real employee data, passwords, photos, tokens or secrets.
