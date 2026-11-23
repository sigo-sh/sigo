import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

// Sigla Chrome 扩展（MV3，规格 §5.1）：后台 service worker 单文件 ES module → `extension/dist/`，manifest 原样拷过去。
// `extension/dist` 就是「加载已解压的扩展程序」选的目录（Chrome Web Store 送审也打包它）。
const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root,
  build: {
    outDir: join(root, "dist"),
    emptyOutDir: true,
    minify: false,
    lib: {
      entry: join(root, "src/background.ts"),
      formats: ["es"],
      fileName: () => "background.js",
    },
  },
  plugins: [
    {
      name: "sigla-extension-manifest",
      closeBundle() {
        copyFileSync(join(root, "manifest.json"), join(root, "dist/manifest.json"));
      },
    },
  ],
});
