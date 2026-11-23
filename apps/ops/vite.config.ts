/**
 * 运营台构建（ADR-0283 §2）：纯静态 SPA，与 apps/web 同栈（Vite + React + Tailwind v4 + uikit），无 SSR。
 * API 与静态页同源（`/api/ops/v1/*` 由 Worker route 挂在运营台主机名上），构建产物不注入任何 API origin。
 *
 * 本地 dev 只做一件事：把同源 `/api/ops/*` 代理到 `apps/server`（`pnpm -F server dev`，默认 :8787），
 * 让 `http://localhost:7300` 的页面与 API 同源、会话 cookie 能带上。鉴权就是 ADR-0369 的本地会话
 * （终端打印验证码 + TOTP），没有任何本地绕过开关。
 */
import babelPlugin from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** 本地端口固定：`apps/server` 的 `OPS_HOSTNAME=localhost`，页面与代理都落在这个 origin。 */
const DEV_PORT = 7300;
const DEV_API_ORIGIN = process.env["OPS_DEV_API_ORIGIN"] ?? "http://localhost:8787";

export default defineConfig({
  plugins: [
    viteReact(),
    babelPlugin({ presets: [reactCompilerPreset({ target: "19" })] }),
    tailwindcss(),
  ],
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  server: {
    port: DEV_PORT,
    strictPort: true,
    proxy: {
      "/api/ops": {
        target: DEV_API_ORIGIN,
        // Host 改成 API 的 `localhost`：本地 Worker 的 OPS_HOSTNAME = localhost。
        changeOrigin: true,
      },
    },
  },
  build: { outDir: "dist", sourcemap: false },
});
