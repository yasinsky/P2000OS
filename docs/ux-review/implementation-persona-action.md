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
