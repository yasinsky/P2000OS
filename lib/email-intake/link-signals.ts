export type LinkCampaignSignal = {
  key: "utm_source" | "utm_medium" | "utm_campaign" | "utm_content" | "utm_term";
  label: string;
  value: string;
};

const CAMPAIGN_FIELDS = [
  ["utm_source", "Source"],
  ["utm_medium", "Medium"],
  ["utm_campaign", "Campaign"],
  ["utm_content", "Content"],
  ["utm_term", "Term"],
] as const;

function safeSignalValue(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
}

export function extractCampaignSignals(...values: Array<string | null | undefined>): LinkCampaignSignal[] {
  const found = new Map<LinkCampaignSignal["key"], LinkCampaignSignal>();
  for (const value of values) {
    if (!value) continue;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      continue;
    }
    for (const [key, label] of CAMPAIGN_FIELDS) {
      if (found.has(key)) continue;
      const signalValue = safeSignalValue(url.searchParams.get(key) ?? "");
      if (signalValue) found.set(key, { key, label, value: signalValue });
    }
  }
  return [...found.values()];
}
