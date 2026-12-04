import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

// The list convention (docs/ux-review/initiative.md, "Lists and pagination"): numbered pages that name
// how many they move to, inside or directly under the list they page, and never an endless scroll.
async function sources() {
  const files: Array<[string, string]> = [];
  for (const root of ["app", "components"]) {
    for (const entry of await readdir(root, { recursive: true })) {
      const name = String(entry);
      if (/\.tsx?$/.test(name)) files.push([`${root}/${name}`, await readFile(`${root}/${name}`, "utf8")]);
    }
  }
  return files;
}

test("no list loads more rows on scroll or behind a Load more button", async () => {
  for (const [file, source] of await sources()) {
    assert.doesNotMatch(source, /IntersectionObserver|infinite[-_ ]?scroll|["'>]Load more["'<]/i, file);
  }
});

test("every ResultPagination sits in its list's card: embedded in it, or as its own card under it", async () => {
  let uses = 0;
  for (const [file, source] of await sources()) {
    if (file.endsWith("result-pagination.tsx")) continue;
    for (const match of source.matchAll(/<ResultPagination\b[^>]*>/g)) {
      uses += 1;
      assert.match(match[0], /\b(card|embedded)\b/, `${file}: ${match[0].slice(0, 80)}`);
    }
  }
  assert.ok(uses >= 6, "the convention is applied where lists are paged");
});

test("page links say how many items they move to", async () => {
  const source = await readFile("components/rail/result-pagination.tsx", "utf8");
  assert.match(source, /Next \{nextCount\} \{noun\}/);
  assert.match(source, /Previous \{previousCount\} \{noun\}/);
  assert.doesNotMatch(source, /text-brand-ink underline/, "page links look like controls, not inline text");
});
