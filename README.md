# P2000OS / PMM OS

This repository is the consolidated, Git-ready home for PMM OS source code and recovered module versions.

Nothing was deleted from the original locations. Distinct implementations remain separate and are available through the PMM OS module library.

## Included applications

### AI Cost Lab · Platform edition

The repository root contains the newer PMM OS interface: overview, searchable usage ledger, cost intelligence, effective-dated rates, fixed costs, health diagnostics, routing economics, and authenticated event ingestion.

### AI Cost Lab · Operational MVP

`modules/ai-cost-lab-operational` preserves the earlier multi-page implementation. It includes detailed usage routes, provider and rate administration, tool subscriptions, issue handling, settings, calculation and rate-selection services, tests, seed data, migrations, and a server-side PMM OS client.

The two editions intentionally remain independent.

## Run both editions

Install each application once:

```bash
pnpm install
pnpm --dir modules/ai-cost-lab-operational install
```

Then start the complete local workspace:

```bash
pnpm run dev:all
```

- PMM OS module library and platform edition: `http://localhost:3000`
- AI Cost Lab operational MVP: `http://localhost:3002`

Open **All PMM OS modules** in the left navigation to switch between discovered implementations.

## Build everything

```bash
pnpm run build:all
```

## Repository map

```text
P2000OS/
├── app/                              PMM OS shell + platform AI Cost Lab
├── modules/
│   └── ai-cost-lab-operational/      preserved operational MVP
├── docs/
│   └── MODULE_INVENTORY.md           provenance and recovery record
├── db/ and drizzle/                  platform edition data model
├── scripts/dev-all.sh                local multi-app launcher
└── README.md
```

See [docs/MODULE_INVENTORY.md](docs/MODULE_INVENTORY.md) for provenance, exclusions, and the process for adding another recovered version.
