import { QueryClient } from "@tanstack/react-query";
import type { ParsedLocation } from "@tanstack/react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { accountSessionQuery, requireAccount } from "./account-session.ts";

// 账号会话缓存（SIGO-118 A1）：工作台里没有会话的订阅者，缓存不能被闲置回收；
// 否则闲置几分钟后每次导航都要阻塞重取会话，一次取失败就把整页换成路由错误态，侧栏和终端流全部卸载。

const sessionReads = vi.hoisted(() => ({ count: 0, fail: false }));

vi.mock("./account-api.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./account-api.ts")>()),
  readAccountSession: async () => {
    sessionReads.count += 1;
    if (sessionReads.fail) throw new TypeError("offline");
    return {
      user: { id: "u1", name: "Ada", email: "ada@example.com" },
      session: { expiresAt: new Date("2030-01-01T00:00:00Z") },
    };
  },
}));

const SERVICE = new URL("https://relay.example.com");

/** 守卫只读 pathname、search 与 hash；其余字段与本用例无关。 */
function locationAt(pathname: string): ParsedLocation {
  const location: Pick<ParsedLocation, "pathname" | "search" | "searchStr" | "hash" | "href"> = {
    pathname,
    search: {},
    searchStr: "",
    hash: "",
    href: pathname,
  };
  return location as ParsedLocation;
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionReads.count = 0;
  sessionReads.fail = false;
});

afterEach(() => {
  vi.useRealTimers();
});

test("会话缓存闲置很久也不回收，导航时不再重取会话", async () => {
  const queryClient = new QueryClient();
  const location = locationAt("/computers/env");
  await requireAccount({ queryClient, service: SERVICE, location });
  expect(sessionReads.count).toBe(1);

  // 远超 React Query 默认 5 分钟的回收时间；之后会话服务连不上。
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  sessionReads.fail = true;

  await expect(
    requireAccount({ queryClient, service: SERVICE, location }),
  ).resolves.toBeUndefined();
  expect(sessionReads.count).toBe(1);
});

test("退出后缓存置空，守卫去登录页且带上原地址", async () => {
  const queryClient = new QueryClient();
  const location = locationAt("/computers/env");
  await requireAccount({ queryClient, service: SERVICE, location });
  queryClient.setQueryData(accountSessionQuery(SERVICE).queryKey, null);

  await expect(requireAccount({ queryClient, service: SERVICE, location })).rejects.toMatchObject({
    options: { to: "/login", search: { redirect: "/computers/env" } },
  });
  expect(sessionReads.count).toBe(1);
});
