# PMM OS: Claude entry point

Read [docs/ai/README.md](docs/ai/README.md) before working. It owns shared rules, blocker/parking decisions and DoD. For ownership and handoff use [docs/multi-model-collaboration.md](docs/multi-model-collaboration.md). Load the product README and task-specific evidence as directed there.

**Core path first:** while a reproduced core-path failure or a red required check is open, take no new non-core work. Say so and work on the blocker.

## Claude routing suggestions

| Task | Starting model/effort |
| --- | --- |
| Unclear cause, architecture, auth, migration or repeated failed hypothesis | Opus, high; plan mode when helpful |
| Bounded implementation with a reproduction/acceptance criteria | Sonnet, medium |
| Mechanical edit with low risk | Sonnet, low, or Haiku when suitable |
| Bounded scouting | `scout` agent, Haiku |
| Independent review of a stable diff | `reviewer` agent, Sonnet; escalate difficult/high-risk review to Opus |

Use supported settings available in the installed Claude client; do not claim a model/effort change unless it was applied. The model names are routing suggestions, not changes to product AI routing or universal pricing claims.

## Claude usage habits

- Do Opus work (planning, diagnosis) early in the 5-hour window, and on weekdays outside the peak hours (about 14:00-20:00 Stockholm), when the window drains faster.
- Check `/usage` before starting a long or Opus-heavy thread; if headroom is low, start the thread on the Codex option instead.
- `/clear` or a new thread at a handoff boundary keeps each turn cheaper; it does not reset limits.
- Avoid the `opusplan` alias when you want `scout` on Haiku: it is reported to force subagents onto Opus. Use `opus` and enter plan mode manually.

`.claude/agents/scout.md` and `reviewer.md` refer to shared role contracts. `scout` may be used without asking for bounded, read-only searches that would take more than a handful of reads (see the shared agreement). Other agents run only on explicit request; do not launch them merely because this file lists them. Keep one writer. Existing product-manager/PMM agents remain separate roles and are not substitutes for user evidence or technical review.
