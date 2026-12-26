// Draws docs/public/og-image.png, the image that link previews show for the
// site (see docs/.vitepress/social-meta.mjs):
//
//   node packages/website/scripts/og-image.mjs
//
// Needs Google Chrome: set CHROME to its path if it isn't `google-chrome`.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { FONT_FILES } from "../../service/src/static/fonts.ts";

const [NAVY, TEXT, ORANGE, TRACK] = ["#000051", "#24244f", "#d54400", "#eeeef5"];

const publicDir = new URL("../docs/public/", import.meta.url);
const logo = readFileSync(new URL("logo-wordmark.svg", publicDir), "base64");
const fontFace = (weight) => `@font-face {
    font-family: "Source Sans Pro";
    font-weight: ${weight};
    src: url("data:font/woff2;base64,${FONT_FILES[`source-sans-pro-latin-${weight}.woff2`].toString("base64")}");
  }`;

// The results page's limit gauges, one per file, with their limits on one line.
// The sizes are its sample data: index.js, vendor.js and charts.js.
const LIMIT = 1000;
const HEIGHT = 22;
const gauges = [145.42 / 160, 209.77 / 200, 40.26 / 60].map((size, i) => {
  const bar = (width, fill) =>
    `<rect y="${518 + i * 30}" width="${width}" height="${HEIGHT}" fill="${fill}" />`;
  const end = Math.round(size * LIMIT);
  if (end <= LIMIT) return bar(1200, TRACK) + bar(end, NAVY);
  return bar(1200, TRACK) + bar(end, ORANGE) + bar(LIMIT + 10, "#fff") + bar(LIMIT, NAVY);
});

const html = `<!doctype html>
<meta charset="utf-8">
<style>
  ${fontFace(400)}
  ${fontFace(600)}
  body { margin: 0; background: #fff; }
  svg { display: block; }
  text { font: 400 54px "Source Sans Pro"; text-rendering: geometricPrecision; fill: ${TEXT}; }
  .headline { font-weight: 600; font-size: 106px; letter-spacing: -0.015em; fill: ${NAVY}; }
</style>
<svg width="1200" height="630">
  <image href="data:image/svg+xml;base64,${logo}" x="64" y="56" height="56" />

  <!-- Each x puts the ink of the line's first letter at 64, under the logo. -->
  <text class="headline" x="55" y="222">Keep watch of</text>
  <text class="headline" x="63" y="326">your bundle size.</text>
  <text x="61" y="408">Checks JavaScript and CSS file sizes in CI</text>
  <text x="61" y="470">against the limits you set.</text>

  ${gauges.join("\n  ")}
  <rect x="${LIMIT - 5}" y="504" width="10" height="110" fill="${NAVY}" />
</svg>`;

const dir = mkdtempSync(join(tmpdir(), "og-image-"));
try {
  const page = join(dir, "og-image.html");
  writeFileSync(page, html);
  execFileSync(
    process.env.CHROME ?? "google-chrome",
    [
      "--headless",
      `--user-data-dir=${join(dir, "profile")}`,
      "--force-color-profile=srgb",
      "--force-device-scale-factor=2",
      "--hide-scrollbars",
      "--window-size=1200,630",
      `--screenshot=${fileURLToPath(new URL("og-image.png", publicDir))}`,
      pathToFileURL(page).href,
    ],
    { stdio: "pipe" },
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
