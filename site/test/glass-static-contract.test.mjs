import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("account pages carry static glass, no motion on the payment path", async () => {
  for (const page of ["site/public/account.html", "site/public/account-access.html"]) {
    const html = await read(page);
    assert.match(html, /Static glass \(payment path: no motion theatrics/);
    assert.match(html, /backdrop-filter:blur\(14px\)/);
    assert.match(html, /prefers-reduced-transparency:reduce/);
    const glassBlock = html.slice(html.indexOf("Static glass"));
    assert.doesNotMatch(glassBlock, /animation:|@keyframes|scroll-behavior:smooth/);
  }
});

test("landing already carries glass + smooth scroll with reduced-motion guard", async () => {
  const html = await read("site/public/index.html");
  assert.match(html, /backdrop-filter:blur/);
  assert.match(html, /html\{scroll-behavior:smooth\}/);
  assert.match(html, /prefers-reduced-motion:reduce/);
});
