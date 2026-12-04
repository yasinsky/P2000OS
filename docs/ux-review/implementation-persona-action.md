# Suggest persona update from a signal (UX-12 first slice)

4 December 2026. Branch `claude/ux-review-followups`. Status: first UX-12 slice, not deployed. UX-12 is not closed.

## The recorded friction
"A lot of manual work and a lot of guessing" to save a persona update ([20:25](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-2025)) and "from a signal that hints at a persona, we can't really do anything about it" ([20:57](sessions/2026-12-03-S1-competitor-move-2/session.md#say-t-2057); graph edge Signal → persona action, dead end). Before this slice the only entry was the evidence page, and the form opened empty: the person had to retype a claim and paste an exact quote.

## What shipped (no migration, no AI)
- **Suggest persona update** on every Exploration › Signals card that cites evidence. It opens the persona chooser for that signal.
- **Suggested persona.** The chooser names the persona the signal is already linked to, then personas whose own terms appear in the statement (at least two, strongest first; archived personas never), each with the reason. Other personas stay available.
- **Prefilled, editable proposal** (`lib/personas/signal-prefill.ts`): proposed knowledge = the signal's statement, the quote = the signal's stored exact citation from the evidence (so the server's exact-quote check holds), relation = Observed in the source (an opinion signal becomes My interpretation), confidence mapped from the signal's score, source title from the evidence. A note on the form says what was filled and that the topic is a guess to check. Every field stays editable.
- **Save leads to a named destination**: "Saved for review: … waiting in Human review · proposal decisions (N pending decisions). It is not shared knowledge until accepted" (the earlier persona-save contract, including recovery from a lost response).
- **Status where the person started.** The evidence page lists persona proposals made from that evidence with their state and effect: "Waiting for review. Nothing in the persona has changed yet", "Accepted: now shared knowledge in Customer Journey and Market dossier", or "Rejected: not shared knowledge. The source and decision stay in the persona's history", each linking to the persona.
- **Note versus proposal.** The evidence page's annotation section is now "Notes" and says a note stays on that evidence, changes no persona, signal or profile and is not used to train the model; changing persona knowledge is the explicit proposal below it.
- **No silent overwrite**: unchanged. An update to an accepted block is a proposal against its current text; accepting it when the block changed meanwhile is refused.

## Verification
`tests/signal-prefill.test.ts` (3): prefill content and its fallbacks, suggestion order and exclusions (linked persona first, weak and archived excluded), proposal status and effect text. Full serial suite 1224/1224. Browser, local D1: signal card link → chooser with two suggested personas and reasons → persona page opened with title, statement, kind, confidence, source and quote filled in and the "prefilled from a signal" note → Save for review → named notice → the evidence page lists the proposal as Waiting for review.

## Not done
- The topic is always a guess ("Challenges"); there is no mapping from a signal to a persona topic.
- The signal itself is not recorded on the proposal (only its evidence); a proposal does not link back to the signal.
- Prefill for the evidence page's "Update a persona" (no signal) and from Timeline events.
- A reason field separate from the proposed knowledge text.
- Keyboard and narrow-layout checks. Annotation-to-persona suggestions are not built; notes stay notes.

## Persona wizard saves (UX-02, third persona surface)

Traced to `components/persona-wizard.tsx` and `lib/personas/wizard-service.ts`. The draft carries a revision, so a change whose response was lost advanced the server's revision but not the browser's: the next change, or the next file of a multi-file upload, failed with "changed in another tab", and starting a draft or publishing could not be repeated safely (a retried start created a second draft; a retried publish found the draft already deleted).

- **Starting a draft is idempotent.** The browser chooses the draft ID before asking (`draftId` on the frame); a repeated request returns the draft already started, and the ID is not stored in the frame.
- **Publishing is safe to repeat.** A draft always publishes as the same persona (`p-<draft id>`). A retry after the draft was deleted returns that persona, and a retry after an attempt that was cut off between creating the persona and removing the draft finishes the job; there is never a second persona.
- **Every other change reads back.** After a lost response or a revision conflict the browser reads the saved draft: if its revision moved on, it adopts it and says "The response was lost, so this screen was refreshed from the saved draft. Check it before you continue" (or, for a real conflict, that the draft changed and the change may need repeating); if nothing moved, it says nothing was saved. The AI draft, which spends money, therefore shows its saved result instead of inviting a second run. A multi-file upload continues with the recovered revision, counting a document whose answer was lost as added when the draft now lists it.

Tests: `tests/persona-wizard.test.ts` (10): repeated start returns one draft, publish repeat returns the same persona and creates no second one, a half-finished publish is completed by the retry, an unknown draft is still not found. Browser, local D1: with the draft-start response dropped the wizard moved on with the one draft created; with the first publish response dropped the retry landed on the persona page and exactly one persona existed. Not done: browser checks of a dropped AI-draft or upload response (the read-back path is shared with the checked ones), keyboard and narrow-layout checks, and the discard (DELETE) response.
