# P2000OS module inventory

This inventory records the PMM OS codebases discovered during consolidation. Source projects were copied; their originals were not moved, renamed, or deleted.

| Module | Edition | Consolidated location | Original location | Status |
| --- | --- | --- | --- | --- |
| AI Cost Lab | Platform edition | repository root | ChatGPT project mirror `P2000OS/ai-cost-lab` | Current PMM OS shell |
| AI Cost Lab | Operational MVP | `modules/ai-cost-lab-operational` | local Codex review copy `AI Cost Lab` | Preserved, independent |
| AI Cost Centre | Unknown | not present | no source checkout discovered | Reserved for later import |

## Deliberate preservation choices

- The two AI Cost Lab implementations are not merged together. Their data models, navigation, tests, and runtime assumptions differ enough that merging would erase useful history.
- Generated dependencies and runtime state are excluded: `node_modules`, build output, local databases, local runtimes, package caches, and private `.env.local` files.
- Public assets, migrations, tests, reference seed data, API handlers, and documentation are retained.
- The root PMM OS module library links to both editions. Run both local apps with `pnpm run dev:all`.

## Adding another recovered version

1. Copy its source into `modules/<stable-name>` without its `.git`, dependency, build, cache, or secret files.
2. Add it to this inventory.
3. Add a module card to the PMM OS module library.
4. Give it a distinct local port in `scripts/dev-all.sh`.
5. Keep its original README and migration history intact.
