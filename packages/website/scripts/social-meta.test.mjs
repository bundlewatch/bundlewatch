import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import config from "../docs/.vitepress/config/index.mjs";

// Through the site's config, so that the tests fail if the site stops using the hook.
const socialMeta = config.transformHead;

const canonical = (href) => ["link", { rel: "canonical", href }];
const tags = (context) =>
  Object.fromEntries(
    socialMeta(context).map(([, { property, name, content }]) => [property ?? name, content]),
  );

const page = {
  pageData: { title: "Getting started" },
  siteData: { lang: "en-US" },
  description: "Set up BundleWatch in your project.",
  head: [canonical("https://bundlewatch.io/guide/getting-started")],
};

test("a page's link preview has its title, description, canonical URL and a large image", () => {
  const meta = tags(page);
  assert.equal(meta["og:title"], "Getting started");
  assert.equal(meta["og:description"], "Set up BundleWatch in your project.");
  assert.equal(meta["og:url"], "https://bundlewatch.io/guide/getting-started");
  assert.equal(meta["og:locale"], "en_US");
  assert.equal(meta["twitter:card"], "summary_large_image");
});

test("Chinese pages describe the image in Chinese", () => {
  const meta = tags({ ...page, siteData: { lang: "zh-Hans" } });
  assert.equal(meta["og:locale"], "zh_CN");
  assert.match(meta["og:image:alt"], /盯住你的 bundle 体积/);
});

test("the image exists at the size the tags give", () => {
  const meta = tags(page);
  const { pathname } = new URL(meta["og:image"]);
  const png = readFileSync(new URL(`../docs/public${pathname}`, import.meta.url));
  assert.equal(png.toString("latin1", 1, 4), "PNG");
  // The width and height in the PNG's header.
  assert.equal(String(png.readUInt32BE(16)), meta["og:image:width"]);
  assert.equal(String(png.readUInt32BE(20)), meta["og:image:height"]);
});

test("the 404 page, which has no canonical link, gets no link preview", () => {
  assert.deepEqual(socialMeta({ ...page, head: [] }), []);
});
