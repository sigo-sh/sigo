import { describe, expect, it } from "vitest";

import {
  BOT_API_BASE,
  BOT_OAUTH_CALLBACK_PATH,
  BOT_SOCKET_PATH,
  BOT_TELEGRAM_WEBHOOK_PATH,
} from "@sigla/bot/contract";

import { createBotApp } from "./app";

/** 路由表里的业务路由（去掉 `use("*")` 挂的全局中间件）。 */
function routePaths(): string[] {
  return [
    ...new Set(
      createBotApp()
        .routes.map((route) => route.path)
        .filter((path) => path !== "/*"),
    ),
  ];
}

describe("apps/bot 路由表（ADR-0319 §3）", () => {
  it("除 /version 外每条路由都带 /v1", () => {
    const paths = routePaths();
    expect(paths.length).toBeGreaterThan(50);
    expect(
      paths.filter((path) => path !== "/version" && !path.startsWith(`${BOT_API_BASE}/`)),
    ).toEqual([]);
    expect(paths).toContain("/version");
  });

  it("WS、OAuth 回调与 Telegram webhook 也在 /v1 下，地址与契约门的常量一致", () => {
    const paths = routePaths();
    expect(paths).toEqual(
      expect.arrayContaining([BOT_SOCKET_PATH, BOT_OAUTH_CALLBACK_PATH, BOT_TELEGRAM_WEBHOOK_PATH]),
    );
    expect(paths).not.toContain("/ws");
    expect(paths).not.toContain("/telegram/webhook");
  });
});
