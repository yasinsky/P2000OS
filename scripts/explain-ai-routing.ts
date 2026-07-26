const taskId = process.argv[2];
const endpoint = process.env.PMM_OS_URL ?? "http://localhost:3000";
const apiKey = process.env.AI_ROUTER_API_KEY ?? process.env.INGESTION_API_KEY;

if (!taskId) {
  console.error("Usage: npm run ai-routing:explain -- <task-id>");
  process.exit(1);
}
if (!apiKey) {
  console.error("Set AI_ROUTER_API_KEY or INGESTION_API_KEY before requesting diagnostics.");
  process.exit(1);
}

const response = await fetch(
  `${endpoint}/api/v1/ai/tasks/${encodeURIComponent(taskId)}/routing`,
  { headers: { "x-api-key": apiKey } },
);
if (!response.ok) {
  console.error(`Routing diagnostics returned HTTP ${response.status}`);
  process.exit(1);
}

const record = (await response.json()) as Record<string, unknown>;
console.log(JSON.stringify(record, null, 2));

export {};
