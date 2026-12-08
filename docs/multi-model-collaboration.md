# Multi-model collaboration and handoff

The [shared AI working agreement](ai/README.md) owns project rules, blocker/parking classification, roles, escalation and DoD. Both [Claude](../CLAUDE.md) and [Codex](../AGENTS.md) read it. This file owns the coordination procedure and handoff record; provider adapters must not become the source of shared policy.

## Ownership and continuity

1. **One writer per branch.** Record who owns edits. Scouts/reviewers return evidence without applying fixes. Explicit parallel implementation needs separate branches/worktrees and bounded ownership.
2. **Preserve user work.** Inspect the working tree before changing models or rebasing. Commit only task-owned changes when authorized. Never automatically stash, reset or commit someone else's edits. If a safe commit boundary is unavailable, record the exact dirty paths/patch and owner.
3. **Use a durable record.** The issue/PR holds the shared handoff when publication is authorized and available. Otherwise keep a versioned task record or clearly identified local draft. Chat history is not the only copy of decisions. Record actual base/head SHAs, not just branch names.
4. **Review a stable revision.** Give the reviewer the task, acceptance criteria and base/head. Separate the author's reasoning from independent evidence; review new changes after a verdict before treating it as current.
5. **Hand off at boundaries.** Before a model/session switch, before requesting review and after a required-check failure, update progress, verification, blockers and next action. A new session rechecks current GitHub state rather than treating this snapshot as live.

## Handoff format

Put this in the PR description/comment or the identified task record. Link to longer evidence instead of dumping logs.

```text
OWNER / ROLE:
ISSUE / PR OR LOCAL RECORD:
BRANCH / BASE SHA:
HANDOFF HEAD SHA / DIRTY PATHS AND OWNER:
GOAL / ACCEPTANCE CRITERIA:

DONE:
IN PROGRESS:
NOT STARTED:
FILES CHANGED / DO NOT TOUCH:

VALIDATION:
- Exact command, runtime, tested SHA — result
- CI run/link, tested SHA — passed / failed / pending / skipped
- Browser/task evidence — coverage and limits

BLOCKERS:
- Product/safety / verification — evidence, owner, next discriminator
KNOWN RISKS / DECISIONS:
NEXT ACTION:
PARKED DURING THIS SESSION:
- Issue URL or local path — role, Claude option, Codex option, reason, escalate if
```

A parked item gets a separate thread later. Its starter points to `docs/ai/README.md` and the evidence pack; do not require the next model to use another provider's entry file. “No findings” and “not investigated” mean different things.

## CI and release boundaries

The shared agreement defines readiness. Inspect current workflows for the exact gates: [CI](../.github/workflows/ci.yml), [production deployment](../.github/workflows/deploy-production.yml) and the [PR checklist](../.github/pull_request_template.md). Required CI must pass on the code being considered for merge; neither a model verdict nor a passing local subset substitutes for it. Current CI skips drafts and may exclude documentation-only changes. Record the latest applicable tested revision and any unverified delta.

Production remains a human-triggered workflow behind its environment gate, with the full suite on the deployed commit and appropriate smoke verification. Do not substitute direct deployment commands or bypass required checks. A handoff does not itself authorize merge, deployment or external messages.

## Settings to review separately

Repository protection and production environment reviewers are maintainer-owned settings, not established by this document. During the planned enforcement review, verify required PR checks and the docs-only path-filter behavior together so documentation changes neither deadlock nor falsely appear tested. Do not silently change settings, labels, CI filters or approvals while implementing this guidance.
