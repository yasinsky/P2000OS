/** The few Slack Web API calls the connector makes. `fetcher` is injectable so tests never reach Slack. */

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export const SLACK_BOT_SCOPES = ["im:history", "files:read", "chat:write"] as const;

export class SlackApiError extends Error {
  constructor(readonly method: string, readonly code: string) {
    super(`Slack ${method} failed: ${code}`);
  }
}

async function call<T>(fetcher: Fetcher, method: string, token: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetcher(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null) as ({ ok?: boolean; error?: string } & T) | null;
  if (!response.ok || !payload?.ok) throw new SlackApiError(method, payload?.error ?? `http_${response.status}`);
  return payload;
}

export function slackClient(token: string, fetcher: Fetcher = fetch) {
  return {
    async postMessage(channel: string, text: string, blocks?: unknown[], threadTs?: string): Promise<string | null> {
      const result = await call<{ ts?: string }>(fetcher, "chat.postMessage", token, {
        channel, text, ...(blocks ? { blocks } : {}), ...(threadTs ? { thread_ts: threadTs } : {}), unfurl_links: false,
      });
      return result.ts ?? null;
    },
    async updateMessage(channel: string, ts: string, text: string, blocks?: unknown[]) {
      await call(fetcher, "chat.update", token, { channel, ts, text, blocks: blocks ?? [] });
    },
    async openView(triggerId: string, view: unknown) {
      await call(fetcher, "views.open", token, { trigger_id: triggerId, view });
    },
    /** Downloads a file the bot was sent. Only Slack's own file host is contacted, and only up to `maxBytes`. */
    async downloadFile(url: string, maxBytes: number): Promise<ArrayBuffer> {
      let host = "";
      try { host = new URL(url).hostname; } catch { /* handled below */ }
      if (host !== "files.slack.com") throw new SlackApiError("file.download", "unexpected_host");
      const response = await fetcher(url, { headers: { authorization: `Bearer ${token}` } });
      // Without files:read Slack answers 200 with its sign-in page instead of the file.
      if (!response.ok || (response.headers.get("content-type") ?? "").startsWith("text/html")) {
        throw new SlackApiError("file.download", `http_${response.status}`);
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > maxBytes) throw new SlackApiError("file.download", "too_large");
      return bytes;
    },
  };
}

export type SlackClient = ReturnType<typeof slackClient>;

export function authorizeUrl(clientId: string, redirectUri: string, state: string) {
  const url = new URL("https://slack.com/oauth/v2/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("scope", SLACK_BOT_SCOPES.join(","));
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

export interface OAuthGrant { teamId: string; teamName: string | null; botUserId: string | null; botToken: string; slackUserId: string }

export async function exchangeCode(
  input: { clientId: string; clientSecret: string; code: string; redirectUri: string }, fetcher: Fetcher = fetch,
): Promise<OAuthGrant> {
  const response = await fetcher("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: input.clientId, client_secret: input.clientSecret, code: input.code, redirect_uri: input.redirectUri }).toString(),
  });
  const payload = await response.json().catch(() => null) as {
    ok?: boolean; error?: string; access_token?: string; bot_user_id?: string;
    team?: { id?: string; name?: string }; authed_user?: { id?: string };
  } | null;
  if (!payload?.ok || !payload.access_token || !payload.team?.id || !payload.authed_user?.id) {
    throw new SlackApiError("oauth.v2.access", payload?.error ?? `http_${response.status}`);
  }
  return {
    teamId: payload.team.id, teamName: payload.team.name ?? null, botUserId: payload.bot_user_id ?? null,
    botToken: payload.access_token, slackUserId: payload.authed_user.id,
  };
}
