# Capture a discovered document (UX-17 first slice)

4 December 2026. Branch `claude/ux-review-followups`. Status: first UX-17 slice, not deployed. UX-17 is not closed.

## The recorded friction
In the S1 recording a captured customer-story page showed "Download case study" and there was no way to act on it ([02:59](sessions/2026-12-03-S1-competitor-move/session.md#say-t-0259); graph edge Files → discovery, dead end).

## What shipped
- **Documents this page links to**, in the Files preview of a web page and on the evidence page, read from the page's stored HTML with the existing gated-downloads finder (`findAssets`). No fetch happens until the person chooses. No migration.
- **Capture document** appears only for a direct PDF link. It reuses the existing bounded capture (`saveFileFromUrl`: robots and size limits, 8 MB, the original stored with the text) and keeps provenance in the evidence metadata: the parent page's evidence ID and address and the words of the link.
- **Status and destination.** Running, captured ("Open the captured evidence →"), failed or blocked, each persisted: the request reference is saved first, so a lost response or a reload reads the saved outcome (`GET …/evidence/:id/documents?requestId=&url=`), and a replay never fetches again (operation type `document_capture`, correlation key per request, parent page and link).
- **Duplicates.** A document whose address is already stored shows "Already captured" with a link to that evidence and is never fetched; a file whose text matches stored evidence is saved and reported as linked as a duplicate.
- **Restrictions say what to do.** A site that requires sign-in or blocks automated access, a link that is not a PDF, a file over 8 MB, or a broken link each fail with a plain next step ("Download it yourself and add it in Files"); nothing is saved.
- **Landing links are not captured.** A button that leads to a page, which may sit behind a sign-up form, shows "Open the page ↗" and the instruction to download the file and add it in Files. Only a link detected on that page can be captured (an arbitrary address is refused).

## Verification
`tests/page-documents.test.ts` (6): detection (file, landing, ignored navigation), stored-address handling, failure wording, capture with provenance and replay without a second fetch, refusal of off-page and landing links, already-captured pointing at existing evidence, blocked and non-PDF failures surviving a reload, duplicate flagging. Browser, local D1: the Files preview and the evidence page list a direct PDF, an already captured report (linking to its evidence) and a landing link; capturing the unreachable host showed the failure with its next step, a dropped response read back the saved failure, and the failure persisted across a page change. The success path was verified by tests only (no reachable PDF in the local fixture).

## Not done
- Non-PDF documents (the existing capture supports PDF only; PPTX and others still go through Files upload).
- Following a landing link to read its gate and offer the file (the gated-downloads discovery lane does this from Discovery, not from a page).
- Capturing from a page other than stored evidence (for example a live source preview), and capturing several documents in one step.
- Keyboard and narrow-layout checks.
