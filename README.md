# Kids World Workforce

A responsive workforce-management **frontend prototype** for an employee/store operations workflow. The current application demonstrates administrator and employee views for attendance, leave requests, employee records, reports, and activity history.

> **Important status note:** The default branch is a browser-side demo, not a connected production workforce system. It seeds demonstration records and persists changes in the browser's `localStorage`. The `server/routes/api/` directory is currently only a placeholder. There is no implemented API/database authentication layer in this branch.

## What the current demo contains

- Administrator and employee dashboard modes
- Demonstration employee records and attendance history
- Attendance status, check-in/check-out UI, and monthly summaries
- Absence/leave request workflow in local demo state
- Holiday and weekly-off configuration in the UI
- Activity log and dashboard summaries
- Spreadsheet export using SheetJS
- Camera/location-related interface flows for demonstration
- Responsive React interface with charts and reusable UI components

All seeded employee data, attendance values, dates, locations, and sample records are demonstration content. They are not real workforce records.

## Technology

| Area | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite |
| UI | Tailwind CSS, Radix UI / shadcn-style components |
| Charts | Recharts |
| Spreadsheet export | SheetJS (`xlsx`) |
| Routing | React Router |
| Current persistence | Browser `localStorage` |

## Project structure

```text
kids-world-workforce/
├── public/                 # Static assets
├── server/
│   └── routes/api/         # Placeholder; API not implemented yet
├── src/
│   ├── components/ui/      # Reusable interface components
│   ├── hooks/              # Shared React hooks
│   ├── lib/                # UI utilities
│   ├── pages/               # Main workforce demo screen
│   ├── App.tsx
│   └── main.tsx
├── package.json
├── pnpm-lock.yaml
├── vite.config.ts
├── vercel.json
└── README.md
```

## Run locally

This repository includes a pnpm lockfile, so use pnpm to keep dependency resolution consistent.

```bash
git clone https://github.com/shiva31rama-cell/kids-world-workforce.git
cd kids-world-workforce
pnpm install
pnpm dev
```

Create a production build and run lint checks:

```bash
pnpm build
pnpm lint
```

## Data and security boundaries

- The application stores its current demo state in the browser under the `kw-workforce-demo` local-storage key.
- Clearing browser storage or changing browsers can reset or separate the demo data.
- Client-side role switching is not server-side authentication or authorisation.
- Camera permission or a location reading alone is not identity verification or proof of workplace presence.
- Do not enter real employee details, contact information, attendance, or sensitive records into this prototype.

## Work required before production use

1. Design the backend data model and API for employees, shifts, attendance, leave requests, holidays, and audit events.
2. Implement real authentication, role-based authorisation, and server-side validation.
3. Replace local-storage persistence with a database and controlled API access.
4. Implement secure attendance verification with clear consent, retention, and fallback rules.
5. Add automated tests, audit logging, backups, monitoring, and deployment configuration.
6. Validate exports, access controls, mobile usability, and data-protection requirements.

This README describes the code present on the default branch; it does not claim that planned backend capabilities are implemented.
