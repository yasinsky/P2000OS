# Email preview renderer

This independently deployed Cloudflare Browser Run Worker accepts only authenticated `POST` requests containing already-sanitized HTML bytes. It never accepts a URL, blocks every browser network request, disables JavaScript and cache, renders a fresh isolated context at device scale 1, and returns an exact 1200 × 1600 PNG.

## Configure and deploy

```bash
npx wrangler secret put RENDERER_SHARED_SECRET --config workers/email-preview-renderer/wrangler.jsonc
npm run deploy:email-preview-renderer
```

Use the same random value for the Supabase `EI_PREVIEW_RENDERER_SECRET` function secret. Configure `EMAIL_PREVIEW_RENDERER_URL` in Supabase to the deployed Worker URL. Rotate this secret independently from the Vault dispatch secret. Do not add the Browser Run binding to the main PMM OS Worker.

The committed `RENDERER_VERSION` is audit metadata. Change it for renderer-runtime or deployment-policy changes; change `safe-preview-v1` in the shared policy whenever any byte-affecting HTML, sanitizer, source-projection, viewport, scale, or font rule changes.
