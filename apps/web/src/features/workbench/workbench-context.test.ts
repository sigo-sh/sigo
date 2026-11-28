import { afterEach, describe, expect, test, vi } from "vitest";

import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import { resolveWorkbench } from "./workbench-context.ts";

// 本机电脑怎么连只看「本机环境连接」一个维度（ADR-0014）：桌面窗口与本机浏览器都走同源 `/api`，
// 桌面的同源请求由工作台协议转给 Companion；Host 只决定原生壳能力和账号材料从哪来。

const LOCAL = "6f1c2b0a-5d3e-4f7a-9b8c-1d2e3f4a5b6c";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function requestedPath(host: DesktopWorkbench | undefined) {
  const workbench = resolveWorkbench({
    host,
    localEnvironmentId: LOCAL,
    service: undefined,
    environmentId: LOCAL,
  });
  const paths: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      paths.push(new URL(new Request(input, init).url).pathname);
      return new Response("{}", { headers: { "Content-Type": "application/json" } });
    }),
  );
  await workbench?.client.api.post("http://page.test/api/terminals", { json: {} }).json();
  return { workbench, paths };
}

describe("本机电脑的接口", () => {
  test("桌面与本机浏览器同一种本机连接：同源 `/api`，不改写路径", async () => {
    const desktop = await requestedPath({ titleBar: "native" } as unknown as DesktopWorkbench);
    const browser = await requestedPath(undefined);
    expect(desktop.workbench?.client.target.via).toBe("local");
    expect(desktop.workbench?.client).toBe(browser.workbench?.client);
    expect(desktop.paths).toEqual(["/api/terminals"]);
    expect(browser.paths).toEqual(["/api/terminals"]);
  });
});
