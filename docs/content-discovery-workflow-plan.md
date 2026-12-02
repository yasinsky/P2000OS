# Content discovery workflow: plan

Status: proposal, nothing built. Goal: from day one the user confirms AI discoveries, and every company gets even coverage across source types and buying stages, with the manual steps (gated downloads) kept inside a trackable, dismissible workstream.

## What exists (reuse, do not rebuild)

| Need | Existing piece |
|---|---|
| Find official sources, trust tiers, identity check | `source-discovery*.ts`, `search-discovery*.ts`, `tavily-discovery.ts`, `candidate-identity.ts` |
| Onboarding per-class checklist (Monitor / Collect once / Ignore / Needs manual access) | `onboarding/source-checklist-step.tsx`, `coverage.ts`, `coverage-grid.tsx` |
| Source register, cadence (`cadenceHours`), monitoring states | `source-register.ts`, `ci_sources`, daily cron `0 5 * * *` |
| Docs/help-center mapping with approve step | `doc-discovery/*`, `doc-discovery-panel.tsx` |
| Stage coverage (8 buying stages) | `funnel-coverage.tsx`, `signals-repository` `FunnelCoverage`, `stage-classification.ts` |
| Personalized capture address, verified senders, raw MIME, 1200x1600 preview PNG, link resolver (e3t wrappers) | Email Intake (`lib/email-intake`, Supabase functions) |
| Import captured email to evidence, dismiss, archive | `dataset-files-import.ts`, `ci_evidence_archive`, `ci_dismissed_imports` |
| File/.eml/PDF drop and review queue | `files-workbench.tsx`, `dataset-files-convert.ts` |
| Slack file/link intake as draft, issue recording | `lib/slack/intake.ts`, `lib/slack/issues.ts` |
| Pending work with a place to return to | `ci_operations` (`awaiting_review`), Issue Center "Awaiting review", `pending-decisions.ts` |

## What is missing (the actual work)

1. A **workstream** object that ties discovery, manual steps and evidence together, per company and lane.
2. **Lane runners**: "release notes by search" and "gated downloads finder".
3. The **manual detour kit** (sign-up helper, alias, drop zone, .eml-to-file pipeline).
4. **Nudges and coverage target** so baseline coverage is visible and prompts the next step.
5. **Exclusions** that are reversible and count as a decision, not a gap.

## Model

Migration `0067_discovery_workstreams.sql` (additive, with a probe, per merge rules):

- `ci_discovery_workstreams`: `id`, `company_id`, `lane`, `state`, `origin` (onboarding | on_demand | monthly | slack), `proposal_json` (candidates with why/ranking), `chosen_json`, `operation_id` (link to `ci_operations`), `expected_sender_domains`, `intake_token`, `expires_at`, `dismissed_reason`, `created_at`, `updated_at`. Unique active row per `(company_id, lane)`.
- `ci_discovery_events`: append-only log (proposed, confirmed, kit_opened, email_received, file_saved, dismissed, reopened, refreshed) so "verify the work was done properly" has a trail.
- Evidence provenance: `ci_evidence_links(evidence_id, workstream_id, role)` where role = `email`, `landing_page`, `file`.

Lanes (v1): `release_notes`, `customer_cases`, `gated_downloads`. Later: `pricing_compare`, `events_webinars`, `newsroom`. A lane maps to source classes and the buying stages it is expected to feed, so coverage is computed per company as lane x stage.

States: `proposed` -> `awaiting_confirm` -> (`monitoring` | `awaiting_manual` -> `awaiting_file`) -> `done`; side exits `dismissed` (reason: excluded by user | company does not publish this), `stale` (waiting > 30 days, or monthly refresh found a better asset), `failed`.

## Lane runners

**Release notes by search.** Query "{Company} release notes" (+ changelog / what's new) through the existing search discovery, classify with `classifyCandidate`, run identity check, show top 1-3 with tier badge. One click confirms: creates the `ci_sources` row (`release_notes`, monitor, `cadenceHours` 720) and the existing scan takes over. Monthly refresh is the normal scan; a changed structure re-opens the workstream as `stale`.

**Gated downloads finder** (on demand per company, never part of the scheduled scan). Steps:
1. Crawl only listing spots: `/customers`, `/case-studies`, `/resources`, `/library`, `/blog` index, sitemap hits, plus inserts found inside the latest N blog posts.
2. Detect asset affordances from link text and attributes ("Download PDF", "Get the report", "Read the case study", `.pdf` hrefs, form modals). Banners and pop-ups are not read; their landing page is reached through these hints.
3. Classify each: `direct` (PDF link, capture automatically through the normal capture path), `form` (needs a person), `unknown`.
4. Rank by (a) lane x stage gap for that company, (b) recency, (c) type weight (case study, whitepaper, ebook, datasheet), (d) AI tiebreak with disclosed input. Propose top 3. Zero results is a valid outcome: offer "this company does not publish this" (dismiss).

## Manual detour kit (per chosen asset)

Opens from the workstream card. Contents:
- Landing-page link and the CTA text found.
- Identity choice: **Capture address** (admin only) or **My own email**.
- Capture address path: "verify alias" check runs first (active handle, verified-sender policy). Vendors send from their own domain, which the current quarantine rule would hold. Fix: workstream carries `expected_sender_domains` plus a per-workstream expiring tag on the address (`{handle}.hi+{token}@...`, Postmark mailbox hash), so mail with a valid token is accepted and attached to the workstream. Everything else stays quarantined.
- Own email path: a drop zone ("Drop the email here or upload the file") appears under the kit. Accepts `.eml` dragged from the mail client, or the downloaded PDF.
- Detection: if the arriving email is a double opt-in confirmation, say so ("click the confirm link in it; the next email carries the file").

Pipeline for an arrived or dropped email:
1. Preserve raw `.eml` and render the preview PNG (reuse Email Intake Phase 4) as evidence of how the email looked.
2. Extract the download link verbatim, unwrap tracking redirects with the existing resolver.
3. Fetch the file (SSRF-safe, size cap, content-sniff, PDF first; pptx via the Dataset Files converter), store through `storeOriginal`, create evidence with `role=file` linked to the email evidence and workstream.
4. If the link expired or needs a login, keep the email evidence, set `awaiting_file`, and prompt for a manual upload in the same drop zone.
5. Workstream moves to `done` after the user confirms the draft in the existing review step (no silent acceptance, no AI on the critical path).

Slack: `.eml` / PDF sent to the bot is matched to an open workstream by sender domain or by replying in the workstream's thread (the nudge message), else falls back to the existing draft flow. The same pipeline runs.

## Where it lives in the product

- **Issue Center**: new category "Discovery" (pending workstreams, stale, failed) plus a "discovery" kind in `pending-decisions.ts` for the Awaiting review view. Each row deep-links to the workstream card. Pending work is the return point.
- **Dataset -> Sources**: new "Discovery coverage" panel, company x lane grid with state, last checked, and Excluded cells with reason and **Reopen**. Same place users already manage sources.
- **Company page**: empty lane shows a one-line CTA ("No customer cases yet. Find them").

## Entry and exit points

Entry: onboarding step after the source checklist (batch propose for all selected companies, review grouped by lane); Sources panel "Find" on any cell; company page CTA; Issue Center row; monthly refresh when a lane has a stronger new asset; Slack nudge; upload in Files with no company match suggests the matching open workstream.

Exit: done (evidence saved and confirmed); dismissed with reason (counts as covered-by-decision, stops nudges, reversible); snoozed 30 days; auto-closed if evidence for the same domain/URL arrives through any channel; stale after 30 days waiting, which surfaces once in Issue Center and then stops nagging.

## Coverage baseline

Target per company: each applicable lane is `monitoring`, `done` or `dismissed`; stages with zero evidence get a gentle prompt linked to the lane that usually feeds them. Show it as a lane x stage matrix next to `funnel-coverage`. Counts only, no good/bad colouring (matches the current convention).

## Phasing (each ships alone)

Decision: within this feature, the manual kit's intake path ships email-intake first (workspace admin: tagged capture address). The non-email path (own email with drop/upload, Slack matching) follows. The rest of the plan keeps its natural order, and the workstream model is channel-neutral so the second path needs no rework.

1. **Foundation**: migration, workstream repo/service, events, Issue Center category, Sources panel with exclusions and reopen. Seed from existing `ci_scan_manifest` coverage so nothing starts empty.
2. **Release-notes lane** plus onboarding batch review and monthly cadence.
3. **Gated-downloads finder** (direct PDFs auto, forms become `awaiting_manual`), top-3 ranking, zero-result handling.
4. **Manual kit, email-intake path (workspace admin)**: per-workstream tagged capture address, Postmark inbound tag lookup before the verified-sender check, alias verification, auto-attach of arriving mail to the workstream, email-to-file pipeline, expired-link fallback. Non-admins see the kit without the capture-address option.
5. **Manual kit, non-email path**: own-email choice, drop zone for a dragged `.eml` or the file, same pipeline without a token; Slack matching.
6. **Nudges, stale handling, monthly new-asset refresh.**

## Risks and decisions

- Quarantine vs vendor senders: **decided, tagged address.** Each workstream gets an unguessable, expiring token in the address (`{handle}.hi+{token}@...`). Mail carrying a valid token is accepted and attached to that workstream; everything else stays quarantined. Token expires with the workstream (`expires_at`) and is revoked on done or dismiss. Postmark inbound function must read the mailbox hash and look it up before the verified-sender check.
- "Admin only" for the capture address: confirm it means workspace admin, and that non-admins only see the own-email path.
- Cost: crawling and AI ranking run on demand with capture credits and the monthly cap (`capture-credits.ts`, `monthly-cap.ts`); show an estimate before running.
- Privacy and terms: the user's name/email goes to the vendor; the kit states this. No CAPTCHA or form automation anywhere, the person submits the form.
- File safety: PDF first; email attachments stay on the existing allowlist; fetched files go through the Dataset Files converter limits (8 MB).
- Verification: unit tests for ranking and affordance detection with fixture pages, fixture-based .eml pipeline test, probe for the migration, then a browser pass of the Issue Center and Sources panel.

## Phase 4 status: sign-up kit, email-intake path (workspace admin)

Built: `ei_capture_tags` and `ei_ingestions.capture_tag_id` (Supabase migration `20261201100000_email_intake_capture_tags.sql`, tags made and revoked only through security-definer functions), tag parsing in `_shared/capture-address.ts`, tag acceptance in `postmark-inbound` (valid, unexpired tag owned by the same user stands in for sender verification; any other tag is ignored, never a rejection), `lib/email-intake/capture-tags.ts`, kit classification and flow (`discovery/kit*.ts`), the admin-only `.../workstreams/{id}/kit` route and the kit panel in the workstream card. Dismissing a workstream closes its address.

Deployment prerequisites (not done by the code change):
1. Apply the Supabase migration to the linked project.
2. Redeploy the `postmark-inbound` Edge Function.
3. Confirm with one real send that Postmark delivers `{handle}.hi+{token}@inbound.pmm.zone` with `OriginalRecipient` or `MailboxHash` intact (the function reads both). Until then the tagged path is verified only against fixtures.
4. The admin's capture address must exist (Settings -> Email capture); the kit says so when it does not.

Not in this phase: the own-email path (drop a dragged `.eml` or upload the file), Slack matching, and a manual retry for a link that stays unreachable.

## Phase 5 status: sign-up kit, own-email path (any member)

Built: the kit panel now offers "Workspace capture address" (admins) or "My own email" (everyone; the only option for members, and for an admin whose capture address is not connected). With your own email, you drag the email you receive into a drop zone as an `.eml` (or choose it), or upload the downloaded PDF or deck. A dropped email is saved verbatim (original `.eml`, readable text, sanitized HTML) as evidence and read exactly like mail that arrives at the capture address: a download link is followed and the file saved, a double opt-in confirmation shows its link for you to click, anything else is just kept. An uploaded file fills the chosen asset it belongs to (sender domain, else title overlap, else the first waiting). Each file or email is handled once by content hash. Route: `POST .../workstreams/{id}/kit/drop`.

Slack: a file added in Slack for a company that has a download waiting counts toward that workstream (PDF or deck fills its asset; an `.eml` is read like a dropped email) and the confirmation says so. The match never blocks the add.

Not in this phase: dropping a `.msg` (refused with a "save as .eml" hint), attachments inside a dropped email, a Slack nudge thread that matches by reply, and the Sources coverage panel.

## Phase 6 status: nudges, stale handling, monthly refresh

Built: a daily upkeep job (`discovery/maintenance.ts`, run by the existing 05:00 cron for every workspace). Cheap rules, no requests: snoozes that ran out come back for a decision; a manual step waiting 30 days is marked out of date once, with the reason; a release-notes lane whose monitored source was removed or turned off is marked out of date. One bounded costly rule: finished downloads lanes not looked at for 30 days get a look for new downloads, at most two companies per workspace per day, only proposing ones scoring at least 45 that were not already chosen or stored; otherwise it records `monthly_checked` and stays quiet. A lane the person left out (excluded or not published) is never revisited. Release notes need no separate monthly job: the confirmed source is already scanned every 720 hours.

Nudges are in the app, never automatic spend: the discovery page shows "Baseline coverage: X of Y company lanes decided" with a Find button per undecided company lane, out-of-date items show why and offer Reopen or Leave out, and the Issue Center keeps counting waiting workstreams.

Not done: a Slack nudge. The bot cannot open a direct message today (no proactive messaging); adding it needs a new Slack permission and your approval, and is left out deliberately. Customer cases has a lane name but no finder yet.

## Phase 7 status: coverage panel in Dataset and on the company page

Built: one panel (`discovery-coverage.tsx`, fed by `coverage-server.ts`) shows each company's release-notes and downloadable-content lane with its state, the address being watched, and for a lane left out why ("Left out by you" or "This company does not publish it") and since when, with Reopen. An undecided lane offers Find, "Does not publish this" and "Leave out", so a lane can be excluded without running a search. The panel is mounted in three places: Dataset -> Sources -> Coverage ("Content discovery" card, respects the company scope), each company's Sources tab (`#content-discovery`, the anchor earlier links already pointed at), and the discovery page (baseline coverage). Reopening a left-out lane returns it to "Waiting for you" on the discovery page.

Not done: customer cases still has no finder, so it is not offered; a Slack nudge (see Phase 6).

## Phase 8 status: customer cases finder

Built on a new branch (`claude/customer-cases-finder`, from the merged main). Open customer stories need no email, so this is not the gated finder: it finds the company's customer-stories *directory*, shows how many stories it lists, and the confirmed directory becomes a monitored source whose stories are collected by the existing listing collection.

- **Finding:** directories come from the home page navigation, the conventional addresses (`/customers`, `/case-studies`, `/customer-stories`, ...) and, when a search provider is configured, a search on the company's own domain. Each is read and counted: one link per story under the directory's path, navigation and filters dropped. Fewer than three stories is a testimonial strip and is not offered. Up to three are ranked by story count, how plainly the address names customer stories, and domain; the card shows the count (a floor when the list is paginated) and sample titles.
- **Confirming:** registers the directory as a source (checked every 720 hours, typed as a blog-style listing source, the same treatment as resources hubs), captures it, and collects the first batch of stories. The card says how many were collected, or that none could be and it will retry.
- **Upkeep:** the daily job collects the next batch for each monitored directory once a month (two per workspace per run) and flags the lane out of date if its source is removed or turned off.
- **Where:** discovery page (start form, card), the coverage panel in all three places, routes `POST .../discovery/customer-cases` and `.../customer-cases/confirm`.

Not done: stories behind a form are the gated finder's job; a story-level view (which customers, which industries) is not built.

## Phase 9 status: customer stories as data

Built (branch `claude/customer-stories-view`): a read-only page, `/competitive-intelligence/customer-stories`, that turns the stories collected from each company's confirmed directory into rows: customer, industry, the results the story states, and date, each linking to its evidence. It is derived when the page is read from evidence already stored (stories carry `listing_source_id`), so nothing new is saved, there is no migration, and an archived or recaptured story shows correctly at once. Archived, duplicate and captured error pages are left out.

Everything is deterministic and says only what the text says; no model is called. The customer comes from a short address ("/customers/acme-bank"), else the title ("How Acme Bank cuts..."), else is left blank. An industry needs the title to name it or three separate mentions, and the words that decided it are shown; otherwise "Not stated". A result is the story's own sentence that states a figure (a percentage, "from 12 days to 5", an amount), at most three, not checked. Dates are publication dates only: an undated story shows "No date" and sorts last, because a retrieval date is never a publication date.

Per company the page counts stories, how many state a result and name an industry, the industries represented (click to filter, including "Not stated") and the spread by year. Reached from "View stories" on the coverage panel and on the monitored card.

Not done: correcting a customer or industry by hand, an AI reading for stories the rules cannot place, and a comparison across companies.

## Fix: existing sources count as covered

A company whose release notes were already monitored (found by the earlier scan, before discovery) showed "Not started", and Find reported "nothing found" because it correctly skips an address that is already a source. Now a monitored release-notes source counts as the lane being covered on the coverage panel (shown as "Monitored", "In your sources"; a person's own decision on the lane still wins), and Find settles the lane with that existing source instead of searching: no search is spent, and a lane stuck on "nothing found" is settled by "Search again". Customer stories does the same when the directory it finds is already a source.

## Consolidation, phase 1: a way back from content discovery

Content discovery and customer stories were not registered in `lib/working-context.ts`, so no return destination was saved on arrival and neither page had a back link. Both are now valid return destinations and carry the way back (`returnTo`) through each step. Both pages show "← Back to ..." naming where the person came from, defaulting to Dataset · Sources · Coverage. Entry links that carried no context now do: the Issue Center's discovery group and items, the onboarding link, and "View stories". The label for a Dataset view is now specific ("Dataset · Sources · Coverage"). Remaining phases (moving the Exploration Gap check into Dataset · Sources · Coverage, merging it with the source-class grid, retiring the Ask view, and deciding discovery inline) are not started.
## Consolidation, phase 2: Gap check in Dataset · Sources · Coverage

The gap check (your own company against each tracked competitor, by source class, topic and period, from the last 18 months of stored evidence) is now computed in the Coverage view (`gap-check-server.ts`, using the coverage already loaded there) and shown under "Gaps compared with {your company}", above Content discovery. It respects the company scope filter, keeps the "Research" action (the existing gap search, approval-gated because it costs money), and says "Mark your own company in Dataset, Companies" when none is marked. The Exploration · Ask · Gap check view still exists for now: removing it, redirecting `/exploration?view=gaps`, and merging source-class gaps into the grid are phases 3 and 4.

## Consolidation, phase 3: source-class gaps on the grid

A source-class gap (you hold material in a class and a competitor has none) is now shown once, on the matching cell of "Coverage by source class": a "▲ Research" mark that opens the same approval-gated gap search as the list (a gap only you can answer shows the mark without the action and says so). The list below keeps what the grid cannot show (topics, periods, and classes the grid has no column for) and says how many class gaps are marked above. The grid and the list share one research drawer (`gap-research.tsx`); the Exploration view still works on its own until phase 4 removes it. A legend line explains the mark.

## Consolidation, phase 4: Gap check retired from Exploration

Exploration · Ask now has Ask evidence, Regulators, Questions for you and Frameworks. The Gap check view is gone: its source-class gaps are marks on the Coverage grid and its topic and period gaps are listed beneath it, in Dataset · Sources · Coverage. An old link or bookmark to `/exploration?view=gaps` redirects there and keeps the company scope. "Questions for you" still holds the gaps a search cannot fill, built the same way as before; it links to Coverage for the ones a search can, and Coverage links back to Questions for the ones only you can answer. Deciding discovery items inline in Coverage (phase 5) is not started.

## Consolidation, phase 5: decide discovery items inline in Coverage

The workstream cards that wait for a person (confirm what was found, leave out, ask later, the sign-up kit, out-of-date items) now appear in Dataset · Sources · Coverage under "Waiting for your decision", inside the Content discovery card, and respect the company scope. The lane panel's "Open" becomes "Decide below" and jumps to the card; deciding refreshes the page in place, so a decision needs no navigation. One loader (`cards-server.ts`) builds the cards for both Coverage and the discovery page, so a card says the same thing in both. `/competitive-intelligence/discovery` stays as the deep link (Issue Center, onboarding) for searches across all companies and for lanes already decided, with its back link. The company page's Content discovery section still links out to that page.

## Fix: release-notes candidates are sections, not posts or announcements

Found walking through the production cards: Workiva's single help-center article ("Release Notes May 24 - May 30, 2025") was offered as a candidate, and the scan's press releases (a news-releases address that names the company) could pass as release notes. The finder now drops a single post (a help-center `/articles/…` page, or an address ending in a date) because monitoring a post watches nothing new, and it no longer treats "press-releases" or "news-releases" as release notes. Sections, listings and versioned release pages are still offered.
## Company identity, step A: other names and other domains

A company is no longer only its name and one website. Each company has "Also known as" names and "Other domains it owns" (migration `0068_company_identity.sql`, edited under "Names and domains" on the company profile). One helper (`company-identity.ts`) gives the names and domains, and everything that attributed things by name or website now uses it:

- **Discovery:** a page on an owned domain is tier A (the company's own), like its website. Release notes, customer stories and downloads search and read those domains too, and release-notes search also runs under another name.
- **Files, emails, Slack:** a sender on an owned domain, or a file/subject/body naming another name, is matched to the company (the same tie rules apply, so an ambiguous match still asks).
- **Source register and hand-added source checks:** owned domains are official, and other names count as aliases.
- **Mentions:** the company profile lists other companies' evidence that names the company or another name it is known by, as whole words. It is read from stored evidence when the page opens, so nothing is written and nothing goes stale. Evidence stays under the company it was collected for; this is a link to it.

Not in this step (steps B and C): remembering look-alikes a person rejects, building the "is this the right company?" vocabulary from the company's own site instead of a fixed list, and the shared-name flag. Filling in Vicosight's alias and domain on production is a data change for you to approve.

## Company identity, step B: look-alikes are remembered, and the field comes from the company's own site

- **Look-alike memory** (migration `0069_company_lookalikes.sql`): a site found to be another organisation with a similar name is remembered for that company, by site. A later search neither offers nor reads it again. The identity check records its own rejections (automatic) and a person can say "This is another organisation" on any candidate (a person's decision is never replaced by an automatic one). Release-notes cards show them under a collapsed "Looks like another organisation" group, each with "This is ours after all", which forgets the decision. A site the company declared as its own is never filtered out.
- **Field terms from the company's own site**: the "is this the right company?" check no longer judges every company by a fixed financial-reporting list. For release notes it reads the company's own home page and uses its most repeated distinctive words and pairs. If nothing can be learned, a name match off the company's domain is left for a person ("check this is the right company") rather than rejected.
- **A page that could not be read is never the suggested answer**: its button reads "I checked it, use it" and is not the primary action.

Not in this step (step C): the shared-name flag and stricter name-only matching and auto-trust. Look-alike memory covers release notes; customer stories and downloads do not use the identity check yet.

## Company identity, step C: a shared name needs more than the name

A company can be marked "Other organisations share this name" under Names and domains (migration `0071_company_name_shared.sql`, column `name_shared`). A name is then not enough:

- **Files, emails and Slack:** a file or email is matched to the company by name only when it also carries one of the company's domains anywhere in it (a link, an address, a footer). Otherwise it is left for a person. A sender on the company's own domain still matches.
- **Mentions:** another company's evidence counts as naming it only when that evidence also carries one of its domains.
- **Source identity:** off the company's own domain, a page is never "confirmed" by name, terms and a link back; it stays "ambiguous" for a person to check. The company's own domain is still trusted.
- **Already in place and unchanged:** only a page on the company's own domain (tier A) is ever added automatically.

Not in this step: suggesting the flag when a look-alike is rejected, and look-alike memory for customer stories and downloads.
