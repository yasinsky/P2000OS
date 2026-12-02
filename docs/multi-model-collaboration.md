# Working with more than one AI model on this repo

Applies when two models (or two sessions of one model) take turns on the same change.

## Operating rules

1. **One writer at a time.** One model owns the branch and its edits. The other may review but does not edit that branch. Before switching, the writer commits or stashes and records the exact branch and commit. For real parallel work, use separate branches or worktrees and integrate through a PR.
2. **GitHub is the shared memory.** The issue and PR are the durable record, not either model's chat history. Put the current handoff in the PR description or a PR comment and update it at every model switch. The working tree and commit SHA are the source of truth for code state.
3. **Distinct roles.** Example: model A plans and implements; model B reviews the diff against the acceptance criteria and names missing tests. Reviewer suggestions go back to the writer; the reviewer does not edit.
4. **CI decides whether code passes, not a model.**
   - `CI` runs lint, the migration check and the full test suite on every non-draft PR.
   - `Deploy production` always runs the full test suite on the exact commit it deploys.
   - Production deploy is a human-triggered workflow run behind the `production` environment. Never run `wrangler deploy` directly and never skip tests.
5. **Hand off at boundaries:** before a model switch, before requesting review, and after a CI failure.

## Handoff format

Paste into the PR description (or a PR comment) and refresh at each switch.

```text
OWNER / ROLE:
ISSUE / PR:
BRANCH:
HANDOFF COMMIT (SHA):
GOAL / ACCEPTANCE CRITERIA:

DONE:
IN PROGRESS:
NOT STARTED:
FILES CHANGED:

VALIDATION:
- Exact command — result
- CI run/link — status

KNOWN RISKS / DECISIONS:
NEXT ACTION:
DO NOT:
- [anything explicitly out of scope or unsafe]
```

## Repository settings that complete the gate

These live in GitHub, not in the repo, so a maintainer must set them:

- **Protect `main`:** require a PR, disallow direct pushes, and mark the `CI / check` status as required. `CI` skips `**.md` and `docs/**`, so a docs-only PR never reports the check; either let admins merge those or drop `paths-ignore` from `ci.yml`.
- **`production` environment:** add required reviewers so a deploy needs a human approval.
