import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 组件 Gallery（SIGO-136）：开发专用的独立入口，输出到 node_modules 缓存目录，不进生产 dist。
// 生产构建（vite.config.ts）由 TanStack Start 预渲染 SPA 壳，不引用 gallery.html，Gallery 与 fixture
// 不会被打进去；tooling/tests/web-bundle.test.mjs 核对这一点。Gallery 只渲染组件库，不需要路由与 Start 插件，
// 所以这里不继承生产配置，只复用同一套 Tailwind 与 React Compiler。Playwright 用本配置 build + preview 起静态站。
export default defineConfig({
  plugins: [tailwindcss(), react({ compiler: true })],
  build: {
    outDir: "node_modules/.cache/sigo-gallery",
    emptyOutDir: true,
    // Gallery 把整个组件库打进一个入口，体积告警对开发站没有意义。
    chunkSizeWarningLimit: 8192,
    rolldownOptions: { input: "gallery.html" },
  },
});
