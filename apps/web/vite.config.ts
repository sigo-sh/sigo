import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { externalizeShellScripts } from "./shell-csp-plugin.ts";

// ADR-0011：TanStack Start 只开 SPA 模式。构建期在 Node 里预渲染 SPA 壳，写成产物根目录的 `index.html`；
// 不做运行时 SSR，不用 server functions / server routes。客户端产物直接落在 `dist/`（`@sigo/web/assets`），
// 预渲染用的服务端产物放进 node_modules 缓存，不进部署物。
// React Compiler 走 Oxc 原生（oxc-transform-react），插件放在 tanstackStart() 之后；
// 行为与 Babel 不一致时按 ADR-0005 回退到 @rolldown/plugin-babel。
export default defineConfig({
  plugins: [
    tanstackStart({
      spa: { enabled: true, prerender: { outputPath: "/index" } },
      router: { quoteStyle: "double", semicolons: true },
    }),
    tailwindcss(),
    react({ compiler: true }),
    externalizeShellScripts(),
  ],
  environments: {
    client: { build: { outDir: "dist" } },
    ssr: { build: { outDir: "node_modules/.cache/start-ssr", emptyOutDir: true } },
  },
  // manifest 给 tooling/tests/web-bundle.test.mjs 核对首屏 chunk 的组成（如 motion 特性包懒加载）。
  build: { manifest: true },
});
