import { createServer } from "node:net";

import { afterEach, expect, test } from "vitest";

import { startViteDev } from "./vite-dev.ts";

// `pnpm dev` 页面要跨源隔离（ADR-0028）：SPA 的 HTML 回退（深链接，如 /computers/<id>）同样要带 COOP/COEP/CORP，
// 否则 `crossOriginIsolated` 为 false、本地终端引擎拿不到 SharedArrayBuffer（SIGO-298）。

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (!address || typeof address === "string") throw new Error("Unable to allocate port.");
  return address.port;
}

test(
  "deep-link SPA HTML fallback includes cross-origin isolation headers",
  { timeout: 60_000 },
  async () => {
    const port = await freePort();
    const server = await startViteDev({
      port,
      companionOrigin: "http://127.0.0.1:9",
      environmentId: "env-test",
      instance: "test",
      branch: "test",
    });
    close = () => server.close();
    for (const path of ["/", "/computers/env-test?space=s1"]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        headers: { Accept: "text/html" },
      });
      expect(response.headers.get("content-type")).toContain("text/html");
      expect({
        path,
        coop: response.headers.get("cross-origin-opener-policy"),
        coep: response.headers.get("cross-origin-embedder-policy"),
        corp: response.headers.get("cross-origin-resource-policy"),
      }).toEqual({
        path,
        coop: "same-origin",
        coep: "require-corp",
        corp: "same-origin",
      });
    }
  },
);
