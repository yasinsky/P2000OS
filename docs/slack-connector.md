# Slack connector

Send a file, or paste a web link, to the PMM OS bot in a Slack direct message. The bot reads it, replies with the company and labels it recognised, and adds it to **Dataset → Files** after you confirm. It works for the admin and for every member: a file lands in the workspace of the person who sent it.

**Status (14 November 2026):** Phase 1 (file intake) is implemented and covered by `tests/slack-connector.test.ts`. It has not been deployed or exercised against a real Slack workspace. Pasted links and failure records in the Issue Center are implemented the same way. Querying insights and Signals from Slack is not built.

## What happens to a file

1. Slack calls `POST /api/slack/events`. The Worker checks Slack's signature, answers within three seconds and continues in the background.
2. The Slack user is looked up in `slack_user_links`. An unknown user gets a one-time link and nothing else; the file is not downloaded.
3. In that person's workspace the file goes through `convertFile`, the same deterministic converter as an upload in Dataset Files: `.eml`, `.pdf`, `.pptx`, `.md`, up to 8 MB. No AI is called.
4. The original is stored in R2 (`storeOriginal`), duplicates are checked (`findDuplicate`), and the draft is saved in `slack_intake_drafts`.
5. The bot replies in the thread with title, type, pages, date, a company menu (preset when recognised), a labels menu and three buttons: **Add to Dataset**, **Edit details** (title and date), **Dismiss**.
6. **Add to Dataset** runs `confirmReviewedUpload`, the same confirmation the Files page uses. A draft can be added once, however many times the button is pressed.

Up to five files per message are read.

## Pasted links

A link in the message text (up to three per message, Slack's own hosts excluded) is read like a page the app collects: a direct fetch first, then, when the site blocks it, the browser-based capture tool (Browserless or Firecrawl) under the workspace's monthly allowance and the site's robots rules. The text becomes a Markdown draft that keeps the page address as its source and goes through the same company menu, labels and **Add to Dataset** confirmation. The feed and search-snippet routes used for registered sources are not tried for a pasted link.

## Failures

A failure the person cannot fix is written to **Issue Center → Slack intake** (type `slack`, one record per stage and code, repeats raise the count): download refused by Slack, a file that cannot be read, a link that did not load, an unexpected confirm error, and any file or link still unfinished after 25 seconds. At 25 seconds the bot also tells the person it was stopped, which replaces the earlier silent loss. A person's own mistake (unsupported type, over 8 MB, a login page, a robots refusal) is only answered in the thread.

## Differences from the Files page

- A file that contradicts statements already in the Dataset cannot be resolved in Slack. The bot says so and the draft stays pending; upload the file in Dataset → Files to make that decision there.
- The "Open in PMM OS" link goes to Dataset → Files, not to the individual file.
- Pending Slack drafts are not listed in the Files page.

## Who can reach what

- `/api/slack/events` and `/api/slack/interactions` are the only paths that skip Cloudflare Access sign-in (`isSlackWebhookPath`). They accept a request only with a valid Slack signature no older than five minutes.
- A Slack user reaches a workspace only through a link made by a signed-in person: either by installing the app from Settings, or by pressing **Link this Slack account** on the confirmation shown after opening the bot's one-time link. Opening the link alone links nothing. Slack profile emails are never used to identify anyone.
- A paused or removed member is refused at the next message, because the workspace is resolved from `app_users` every time.
- The bot token is stored encrypted with `CREDENTIALS_MASTER_KEY`. Link codes are stored as hashes, work once and expire after 15 minutes.
- Files are downloaded only from `files.slack.com`.

## Data

Migration `0045_slack_connector.sql`. All databases get the tables; the first four are only read from the admin database.

| Table | Database | Holds |
|---|---|---|
| `slack_installations` | admin | Slack team, encrypted bot token, who connected it |
| `slack_user_links` | admin | Slack user → PMM OS email |
| `slack_link_codes` | admin | hashed one-time link codes |
| `slack_events` | admin | event ids seen in the last 24 hours, so redeliveries are ignored |
| `slack_intake_drafts` | each workspace | converted file waiting for confirmation, and its outcome |

## Setup (once, by the admin)

1. Apply the migration to every database:
   ```bash
   npx wrangler d1 migrations apply p2000 --remote
   ```
   Repeat for each member database (`user-1`, `mehanig`, …).
2. Create a Slack app at <https://api.slack.com/apps> from this manifest, then enable public distribution if members use other Slack workspaces:
   ```yaml
   display_information:
     name: PMM OS
   features:
     bot_user:
       display_name: PMM OS
       always_online: true
     app_home:
       messages_tab_enabled: true
       messages_tab_read_only_enabled: false
   oauth_config:
     redirect_urls:
       - https://app.pmm.zone/api/v1/settings/slack/callback
     scopes:
       bot:
         - im:history
         - files:read
         - chat:write
   settings:
     event_subscriptions:
       request_url: https://app.pmm.zone/api/slack/events
       bot_events:
         - message.im
     interactivity:
       is_enabled: true
       request_url: https://app.pmm.zone/api/slack/interactions
   ```
3. Set the secrets (Basic Information → App Credentials). `CREDENTIALS_MASTER_KEY` must already be set.
   ```bash
   npx wrangler secret put SLACK_SIGNING_SECRET
   ```
   ```bash
   npx wrangler secret put SLACK_CLIENT_ID
   ```
   ```bash
   npx wrangler secret put SLACK_CLIENT_SECRET
   ```
4. In Cloudflare Zero Trust, add an Access application for `app.pmm.zone/api/slack/*` with a **Bypass** policy for everyone. Without it Slack's requests are stopped at the sign-in page and Slack cannot verify the event URL. Do not widen the path: the callback and settings routes under `/api/v1/settings/slack/` must stay behind sign-in.
5. Deploy, then open **Settings → Slack** and press **Add to Slack**.

Members connect their own Slack workspace the same way, or, in a Slack workspace where the app is already installed, message the bot and follow its link.

## Code

```text
lib/slack/verify.ts     Slack signature, OAuth state, tokens
lib/slack/client.ts     Slack Web API calls, OAuth exchange, file download
lib/slack/store.ts      installations, links, link codes, event ledger, drafts
lib/slack/blocks.ts     Block Kit messages and reading them back
lib/slack/intake.ts     convert, confirm, dismiss, edit
lib/slack/handler.ts    webhook entry: verify, route, resolve the workspace
lib/slack/settings.ts   data for Settings → Slack
app/api/v1/settings/slack/{install,callback,link}/route.ts
components/rail/slack-settings.tsx
```

`handleSlackWebhook` is called from `worker/index.ts` before the Access check. `lib/slack/handler.ts#onEvent` and `onInteraction` are where slash commands and mentions for insights and Signals would be added.

## Limits

- Background work runs in `waitUntil`, which Cloudflare stops about 30 seconds after the reply. Work still running at 25 seconds is recorded in the Issue Center and the person is told to send it again. There is no retry queue.
- Removing a Slack workspace in Settings forgets the token and links but does not uninstall the app in Slack.
- Only direct messages are read. Channels, mentions and plain-text notes are ignored or answered with the help text.
