import { defineConfig, mergeConfig } from "vite";

import base from "./vite.config.ts";

// 组件 Gallery（SIGO-136）：开发专用的独立入口，输出到 node_modules 缓存目录，不进生产 dist。
// 生产构建（vite.config.ts）只有 index.html 一个入口，Gallery 与 fixture 不会被打进去；
// tooling/tests/web-bundle.test.mjs 核对这一点。Playwright 用本配置 build + preview 起静态站。
export default mergeConfig(
  base,
  defineConfig({
    build: {
      outDir: "node_modules/.cache/sigo-gallery",
      emptyOutDir: true,
      manifest: false,
      // Gallery 把整个组件库打进一个入口，体积告警对开发站没有意义。
      chunkSizeWarningLimit: 8192,
      rolldownOptions: { input: "gallery.html" },
    },
  }),
);
