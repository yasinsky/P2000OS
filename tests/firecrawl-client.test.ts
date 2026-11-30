import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { FIRECRAWL_SDK_MAX_RETRIES, createFirecrawlSdkClient } from "../lib/competitive-intelligence/firecrawl-client";
import { FIRECRAWL_INTEGRATION_TAG } from "../lib/competitive-intelligence/firecrawl-integration";

test("the Firecrawl SDK client actually sends the request (maxRetries 0 sends nothing)", async () => {
  assert.ok(FIRECRAWL_SDK_MAX_RETRIES >= 1);
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true, data: { markdown: "hi", rawHtml: "<p>hi</p>", metadata: { statusCode: 200 } } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as { port: number };
    const client = createFirecrawlSdkClient({ apiKey: "fc-test", timeoutMs: 5_000, apiUrl: `http://127.0.0.1:${port}` });
    const doc = await client.scrape("https://example.test/", { formats: ["markdown"] });
    assert.equal(doc.markdown, "hi");
    assert.deepEqual(seen, ["POST /v2/scrape"]);
  } finally {
    server.close();
  }
});

test("the integration tag is one Firecrawl accepts (custom tags must start with an underscore)", () => {
  assert.match(FIRECRAWL_INTEGRATION_TAG, /^_.+$/);
});
