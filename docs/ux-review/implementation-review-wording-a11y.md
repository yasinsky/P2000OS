# Review wording, Reject path, provider failures and accessibility

4 December 2026. Branch `claude/ux-remaining-wording-a11y-b1d1d9`, based on main `79c172c` (#289). Not deployed. Product-owner decisions applied: the four event states are reused everywhere; Reject is verified and labelled, not redesigned; provider failures are simulated only; accessibility covers keyboard, focus and announcements on the flows built in this initiative.

## UX-03 queue wording

Every queue now says **Proposed** for what needs a decision and names its unit. Review vocabulary "Awaiting review" and "Needs review" is gone; the four states remain those of `reviewStatus` (AI, unreviewed / Proposed / Accepted / Rejected).

| Place | Before | After |
| --- | --- | --- |
| Company review queue count (`reviewCountLabel`) | 3 sets to review; 4 decisions in 3 sets | 3 proposed sets; 4 proposed items in 3 sets |
| Review item badge | To review | Proposed |
| Activity bar | N awaiting review; N partner names to review | N proposed sets; N partner names proposed |
| Issue Center tab and section | Awaiting review; Awaiting your decision | Proposed sets; Proposed sets, waiting for your decision |
| Candidate panel summary | 1 candidate awaiting review | 1 proposed candidate |
| Files status (a processing state: a run holds proposals) | Needs review | Has proposals |
| Captured email row | needs review | proposed, not imported yet |

Left alone on purpose: "N captured emails / regulation names to review" (they are inbox or triage items, not proposed events), service error text such as "not awaiting review" (409 conflicts), and Trends and thinking points (UX-07).

## Reject path (verified in the local app, then labelled)

| Reject path | Outcome shown | Gap found and fixed |
| --- | --- | --- |
| Timeline candidate (Ask panel) | "Rejected: not on the Timeline. The decision is kept in history." | Was "Rejected · not added to Timeline" with no history statement. Focus now moves to this line. |
| Company queue, event / signal / fact / field | Card says "Rejected: not on the Timeline" / "not added" / "profile stays as it is"; Apply message adds "Rejected: not on the timeline; the decisions are kept in history." | Cards said "Nothing is added" and the Reject hint said "Do not use". Hint now "Not added; kept in history". |
| AI-filed event (event modal) | Controls announce "Rejected: not on the Timeline…". After the refresh the Timeline says "Rejected: “…” is not on the Timeline. The decision is kept in history." | After Reject the modal closed and the Timeline said only "not available… archived, rejected or superseded". It now names the rejection (workspace-scoped lookup, only for rejected events). |
| Persona proposal | "Rejected: “…” is not shared knowledge. The source and decision remain in history." | Already explicit (UX-02 slice); unchanged. |

No new behaviour: Reject writes the same rows as before.

## Provider failures (simulated only)

`tests/provider-failure-states.test.ts` (13 tests) runs the real `SharedAiReasoningRouter` against a scripted provider and the real capture service against a scripted fetch. No key, network or credit is used; the browser check used the local app with no keys connected.

| State | AI actions (candidates, dossier) | Capture |
| --- | --- | --- |
| Unavailable | provider 503 / fetch throws | "could not be reached… Capture again in a few minutes" |
| Quota | HTTP 429 | blocked: "refused the request or is limiting automated access… add the document by upload" |
| Blocked | 401 / 403 | "blocks automated access or needs a login. Connect a page-fetching service" |
| Timeout | provider timeout | "took too long… Capture again in a few minutes" |

Every case asserts a plain message with a next step, no event, evidence or half-saved version, and a retryable operation. Findings fixed:

- When attempts ran out on a provider fault, the reason was "The maximum total attempt count was reached." with code RETRY_LIMIT_REACHED, whose hint says "Your key works". The router now names the provider fault (timeout, quota, auth, unavailable) and keeps the retry-limit code for unusable output only.
- A dossier composed while the provider failed said "AI prose did not pass citation validation". It now gives the real cause and "no AI text was added".
- A recovered Capture failure showed the generic stored message. It now uses the saved error code for the same plain words and next step as a live failure (this closes the known gap noted under Capture).
- The Ask candidate panel now shows the plain explanation, a fix link and "Nothing was saved from this attempt".
- A model not approved for private content is covered too: the provider is never called and the fix link points at keys.

## Accessibility (keyboard, focus, announcements, 24px, 375px)

Method: DOM probes in the browser for target size, names, labels and overflow at 375×812; scripted focus checks for the dialog and the candidate form; code review for live regions. No automated-audit dependency and no screen-reader pass.

| Flow | Finding | Fix |
| --- | --- | --- |
| Timeline candidates | Opening the review form, cancelling, or deciding dropped focus (the pressed control disappeared; the panel remounts after a decision) | Focus moves into the Description field, back to "Add to Timeline · review" on cancel, and to the outcome line after a decision (survives the remount) |
| Event modal | Native dialog | Verified: focus enters the dialog, Escape closes it, focus returns to the same Timeline point |
| Context › Changes | Summary status is server-rendered, so a period change was not announced | `Announce` live region writes the summary after mount |
| Persona save | Notice mounted with the remount after a save | Focus moves to the notice (`role=status`) |
| Backfill | Preview text not live; focus lost when the button was replaced | Preview is a status; focus follows to Capture N or the outcome |
| Capture | Status region already persistent | No change |
| Files list and bulk bar | Selection and bulk outcomes silent; focus lost after Dismiss | Persistent status says "N files selected"; Dismiss and label outcomes are announced; focus returns to the file list |
| Doc discovery panel (nearest "linked documents" surface in the code) | Notice/alert regions mounted only with content | Always-present regions |
| Targets | Buttons, disclosures and standalone links 14–20px tall; Edit 20px wide | `.rail-app` minimum 24px (links inside a sentence stay exempt); two standalone links given 24px |
| 375px layout | Dataset › Sources overflowed the page by 220px (Capture tool select) | Label wraps, select capped to the container |

Not verified: a screen reader, high-zoom or reduced-motion behaviour, native checkbox size (13px, unmodified user-agent control, treated as exempt), the Capture/persona flows by keyboard beyond the probes above, and the personas detail page at 375px (the probe returned no elements for the fixture id used). Document capture and Backfill execution (UX-17) are unchanged apart from announcements.

## Validation

Recorded in the pull request description.
