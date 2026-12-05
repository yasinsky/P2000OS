import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadServerModule } from "./helpers/server-module";

// A page that renders this button on the server crashes (HTTP 500) if one of its hooks is not imported.
// Production shipped exactly that once; rendering it is the cheapest guard.
test("the Backfill button renders on the server", () => {
  const link = ({ children }: { children: unknown }) => children;
  const { BackfillButton } = loadServerModule<typeof import("../components/rail/backfill-button")>(
    "components/rail/backfill-button.tsx", { "./working-context-link": { WorkingContextLink: link } },
  );
  const html = renderToStaticMarkup(createElement(BackfillButton, { sourceId: "src-1" }));
  assert.match(html, /Fill history/);
});
