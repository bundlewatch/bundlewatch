// The tags that social networks and chat apps read to preview a link to a page.
// X falls back to the Open Graph tags for all but the card type.
//
// They cache the image by its URL: to change it, save it under a new name.

const image = "https://bundlewatch.io/og-image.png"; // drawn by scripts/og-image.mjs

const locales = {
  "en-US": {
    locale: "en_US",
    alt: "BundleWatch: Keep watch of your bundle size. Checks JavaScript and CSS file sizes in CI against the limits you set. Below, three bars run towards a limit line, and one goes past it.",
  },
  "zh-Hans": {
    locale: "zh_CN",
    alt: "BundleWatch：盯住你的 bundle 体积。在 CI 中按照你设置的限制检查 JavaScript 和 CSS 文件的体积。下方有三条横条，中间一条超过了限制线。",
  },
};

const og = (property, content) => ["meta", { property: `og:${property}`, content }];

/** VitePress's transformHead hook: runs for each page of a build, not in the dev server. */
export function socialMeta({ pageData, siteData, description, head }) {
  const canonical = head.find(([tag, attrs]) => tag === "link" && attrs.rel === "canonical");
  // The 404 page has no canonical link, and nothing to share.
  if (!canonical) return [];

  const { locale, alt } = locales[siteData.lang];
  return [
    og("type", "website"),
    og("site_name", "BundleWatch"),
    og("locale", locale),
    og("url", canonical[1].href),
    og("title", pageData.title),
    og("description", description),
    og("image", image),
    og("image:type", "image/png"),
    og("image:width", "2400"),
    og("image:height", "1260"),
    og("image:alt", alt),
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
  ];
}
