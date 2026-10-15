// CI receives derived text only. Keep URL originals in the preserved raw email
// in Supabase; evidence text carries just the link's host.
export function redactEmailIntelligenceText(text: string): string {
  return text.replace(/https?:\/\/[^\s<>"'\]\)]+/gi, (url) => {
    try { return `[link: ${new URL(url).hostname}]`; } catch { return "[link]"; }
  });
}
