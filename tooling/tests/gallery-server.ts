import { createHash } from "node:crypto";
import { cwd, env } from "node:process";

// 组件 Gallery（SIGO-136）的静态站：用 vite.gallery.config.ts 构建再 preview。
// 端口按检出路径散列，几个 worktree 同时跑 Playwright 也不撞；SIGO_GALLERY_PORT 可覆盖。
function defaultPort() {
  const digest = createHash("sha256").update(cwd()).digest();
  return 41_000 + (digest.readUInt16BE(0) % 2000);
}

export const galleryPort = Number(env.SIGO_GALLERY_PORT ?? defaultPort());
export const galleryOrigin = `http://127.0.0.1:${galleryPort}`;

const vite = "pnpm --filter @sigo/web exec vite";

export const galleryServer = {
  command: `${vite} build --config vite.gallery.config.ts --logLevel warn && ${vite} preview --config vite.gallery.config.ts --host 127.0.0.1 --port ${galleryPort} --strictPort`,
  url: `${galleryOrigin}/gallery.html`,
  reuseExistingServer: false,
  timeout: 120_000,
};
