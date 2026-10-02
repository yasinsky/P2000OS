# PostHog AI Observability report

## Integration selected

- **Variant:** `ai-observability-manual-capture` for Node.
- **Reason:** The project calls OpenAI and Anthropic through its own `fetch`-based provider adapters rather than a vendor SDK. No higher-level LLM framework SDK is installed, so explicit `$ai_*` capture is the appropriate integration.
- **SDK declared:** `posthog-node` in `package.json`.

## What was instrumented

Manual capture is centralized in `lib/ai-telemetry/posthog-ai-observability.ts` and is invoked by `ExecutionController` immediately after each acquired provider attempt:

- Text-generation attempts emit `$ai_generation` with model, provider, prompt, completion, token counts, latency, stop reason, and errors.
- Embedding attempts emit `$ai_embedding` with the corresponding model, provider, inputs, token counts, and latency.
- Captured prompt and completion content is intentionally sent in `$ai_input` and `$ai_output_choices`, which are AI Observability payload properties.
- Concurrency-limit rejections do not emit a generation because no provider invocation occurred.

## Trace structure and attribution

- **Session:** `workflowId` is sent as `$ai_session_id`, grouping the multi-step email-analysis workflow or the email chat conversation.
- **Trace:** `taskId` is sent as `$ai_trace_id`; retries, repairs, and fallback attempts for the same task share that trace.
- **Distinct ID:** The workflow session ID is used as the stable server-side `distinctId`. The provider boundary has no authenticated user ID, so no user PII is captured.
- **Tools:** The router does not register or dispatch LLM tools, so no `$ai_span` events are required.

## Configuration

The local `.env` was configured through the environment tooling with:

- `POSTHOG_API_KEY`
- `POSTHOG_HOST`

The implementation reads both values from the environment and never embeds them in source. If either is absent, production capture is a no-op; development throws a clear configuration error to prevent silent loss of AI events.

## Privacy mode

- **Effective setting:** `privacyMode: false` in `lib/ai-telemetry/posthog-ai-observability.ts`.
- This is the SDK default and means prompts and completions are captured in AI Observability.
- Before sending prompts or outputs that must not be stored in PostHog, change that option to `privacyMode: true`. Privacy mode excludes `$ai_input` and `$ai_output_choices` from SDK-captured events; it does not remove custom payloads or events already stored.
- See [AI Observability privacy mode](https://posthog.com/docs/ai-observability/privacy-mode).

## How to verify

1. Start the application and submit a message through the authenticated email chat endpoint: `POST /api/v1/email-intake/emails/{emailId}/chat` with its expected `message` payload.
2. Open **AI Observability → Traces** in the configured PostHog project and inspect the newest trace.
3. Confirm that one trace contains all attempts for that chat task. Submit a second chat turn for the same email and confirm both traces share the `email-intake-chat-{emailId}` session ID.

For a multi-step validation, regenerate an email analysis: its extraction layers and optional embeddings should share one workflow session while retaining distinct task traces.

## Verification status

- **Wired, unverified in PostHog:** no provider request was made by this setup process.
- `posthog-node` was installed and `npm run build` completed successfully.

## Run record

The workflow record was written to `.posthog-wizard-cache/.posthog-ai.json`.
