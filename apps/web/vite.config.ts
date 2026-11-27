import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// React Compiler 走 Oxc 原生（oxc-transform-react）；行为与 Babel 不一致时按 ADR-0005 回退到 @rolldown/plugin-babel。
export default defineConfig({
  plugins: [tailwindcss(), react({ compiler: true })],
  // manifest 给 tooling/tests/web-bundle.test.mjs 核对首屏 chunk 的组成（如 motion 特性包懒加载）。
  build: { manifest: true },
});
