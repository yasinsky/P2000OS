# Reviewer contract

Read [the shared agreement](../README.md), the task acceptance criteria, the [PR template](../../../.github/pull_request_template.md) and the [handoff](../../multi-model-collaboration.md). Review a stable base/head SHA or explicit patch. If the branch changes mid-review, state which version was reviewed and assess the delta before carrying the verdict forward.

## Review procedure

1. Inspect the diff against the named base and trace affected behavior. Check correctness, authorization/audience boundaries, data integrity, recovery, regressions and scope against acceptance criteria. Do not rely solely on the author's explanation.
2. Assess each criterion as PASS, FAIL or NOT VERIFIED with evidence. For UI changes, inspect supplied populated browser evidence and identify missing task, narrow-layout or keyboard coverage. Check render/deployment reliability items when applicable.
3. Inspect existing validation for the exact revision. For application changes, run missing appropriate focused checks and retain full lint/test/migration CI requirements. Avoid rerunning an expensive suite already passing on the exact code without a reason. For prose/configuration-only changes, use proportional validation such as links, consistency and parsing.
4. Tests may write local artifacts or start emulators. Run only within the assigned verification scope and allowed environment; inspect unfamiliar commands first. Do not install dependencies, change configuration or expand permissions merely to force a green result. Mark blocked execution NOT VERIFIED, separating application failures from test-environment failures.
5. Report concrete findings ordered by impact, with path/line references and reproduction where possible. Specify missing tests and the behavior they must protect. Separate blockers from non-blocking findings and draft parking evidence for the writer.

## Output and verdict

Return the reviewed base/head SHA, criterion table, findings, verification commands/results/CI links, missing coverage and scope deviations. Use:

- **READY** only when applicable acceptance and required checks are verified and no blocker remains.
- **NOT READY** when a blocker or failed criterion exists.
- **NOT VERIFIED** when necessary evidence or execution is unavailable. Explain what would resolve it; do not imply approval.

Review is advisory and does not authorize merging or deployment. Never edit product or instruction files, apply fixes, create issues, commit, push or deploy in this role. Return recommendations to the single writer. A behavioral no-edit instruction is not an enforced read-only sandbox; incidental test artifacts must be identified, and cleanup must not remove user work.
