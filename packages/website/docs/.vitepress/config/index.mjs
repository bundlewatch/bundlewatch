import { defineConfig } from "vitepress";

import { checkAnchors } from "../check-anchors.mjs";
import { writeLlmsFiles } from "../llms.mjs";
import { socialMeta } from "../social-meta.mjs";
import { en, sidebar } from "./en.mjs";
import { shared } from "./shared.mjs";
import { zh } from "./zh.mjs";

const config = {
  ...shared,

  locales: {
    root: { label: "English", ...en },
    zh: { label: "简体中文", ...zh },
  },

  transformHead: socialMeta,

  buildEnd: ({ srcDir, outDir }) => {
    checkAnchors(outDir);
    writeLlmsFiles({ srcDir, outDir, sidebar });
  },
};

export default defineConfig(config);
