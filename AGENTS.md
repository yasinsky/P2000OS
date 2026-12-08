# PMM OS: Codex entry point

Read [docs/ai/README.md](docs/ai/README.md) before working. It owns shared rules, blocker/parking decisions and DoD. For ownership and handoff use [docs/multi-model-collaboration.md](docs/multi-model-collaboration.md). Load the product README and task-specific evidence as directed there.

**Core path first:** while a reproduced core-path failure or a red required check is open, take no new non-core work. Say so and work on the blocker.

## Codex routing suggestions

| Task | Starting model/effort |
| --- | --- |
| Unclear cause, architecture, auth, migration or repeated failed hypothesis | `gpt-6.2-astra`, high |
| Bounded implementation with a reproduction/acceptance criteria | `gpt-6.2-sol`, medium |
| Mechanical edit with low risk | `gpt-6.2-sol`, low |
| Bounded scouting | `scout`: `gpt-6-luna`, medium |
| Independent review of a stable diff | `reviewer`: `gpt-6.2-sol`, high; escalate difficult/high-risk review to Astra |

Use only models/efforts available in this client. If a suggestion is unavailable, report it and propose a supported alternative. Main-session choices are explicit selections, not an automatic model switch. The project config contains commented examples only until review.

Custom agent definitions live in `.codex/agents/` and refer to shared role contracts. `scout` may be used without asking for bounded, read-only searches that would take more than a handful of reads (see the shared agreement). Other agents run only on explicit request; do not spawn them simply because they are listed. They inherit the parent's permission boundary; prose that prohibits editing is not a separate read-only sandbox. Runtime loading and role behavior still need a fresh-session trial.

Current conventions: [AGENTS.md discovery](https://learn.chatgpt.com/docs/agent-configuration/agents-md), [custom agents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [configuration](https://learn.chatgpt.com/docs/config-file/config-basic). Model routing is a project recommendation informed by [OpenAI's model guidance](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-6.2-astra), checked 8 December 2026.
