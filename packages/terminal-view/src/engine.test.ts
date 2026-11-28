import { expect, test } from "vitest";

import { loadTerminalEngine } from "./index.ts";

// 桌面 CSP 不放行 data: URL（只允许 'self'），引擎 wasm 必须走包里的独立资源地址，不能回退到内嵌的 data URL。
test("引擎 wasm 从包资源地址加载，不走 data URL", async () => {
  await loadTerminalEngine();
  // data: URL 不进资源时间线；能在这里看到 wasm 文件的 http 请求，就说明走的是独立资源地址。
  const fetched = performance
    .getEntriesByType("resource")
    .map((entry) => entry.name)
    .filter((name) => /^https?:\/\/.*ghostty-vt[^/?]*\.wasm$/.test(name));
  expect(fetched).toHaveLength(1);
});

test("同一页面只加载一次", async () => {
  const [first, second] = await Promise.all([loadTerminalEngine(), loadTerminalEngine()]);
  expect(second).toBe(first);
});
