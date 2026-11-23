import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveRendererFile, type IsFile } from "./rendererFiles";

const root = resolve("/bundle/renderer");
const index = join(root, "index.html");
const files = new Set([index, join(root, "assets/app-abc.js"), join(root, "favicon.ico")]);
const isFile: IsFile = async (path) => files.has(path);

describe("resolveRendererFile", () => {
  it("命中真实文件时返回该文件", async () => {
    await expect(resolveRendererFile(root, "/assets/app-abc.js", isFile)).resolves.toBe(
      join(root, "assets/app-abc.js"),
    );
  });

  it("根路径与深路径路由回落 index.html（SPA fallback）", async () => {
    await expect(resolveRendererFile(root, "/", isFile)).resolves.toBe(index);
    await expect(resolveRendererFile(root, "/en-US/trade/ETH", isFile)).resolves.toBe(index);
    await expect(resolveRendererFile(root, "/zh-CN/portfolio/", isFile)).resolves.toBe(index);
    await expect(resolveRendererFile(root, "/en-US/trade/xyz%3AXYZ100", isFile)).resolves.toBe(
      index,
    );
  });

  it("未命中的静态资源返回 null（404），不拿 index.html 冒充", async () => {
    await expect(resolveRendererFile(root, "/assets/missing.js", isFile)).resolves.toBeNull();
    await expect(resolveRendererFile(root, "/fonts/x.woff2", isFile)).resolves.toBeNull();
  });

  it("拒绝逃出产物目录的路径", async () => {
    await expect(resolveRendererFile(root, "/../secret.txt", isFile)).resolves.toBeNull();
    await expect(
      resolveRendererFile(root, "/%2e%2e/%2e%2e/etc/passwd", isFile),
    ).resolves.toBeNull();
    await expect(resolveRendererFile(root, "/..%2Frenderer-evil/a.js", isFile)).resolves.toBeNull();
  });

  it("拒绝非法编码与 NUL", async () => {
    await expect(resolveRendererFile(root, "/%E0%A4%A", isFile)).resolves.toBeNull();
    await expect(resolveRendererFile(root, "/a%00.js", isFile)).resolves.toBeNull();
  });
});
