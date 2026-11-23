import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import {
  BOT_API_BASE,
  BOT_OAUTH_CALLBACK_PATH,
  BOT_SOCKET_PATH,
  BOT_TELEGRAM_WEBHOOK_PATH,
} from "@sigla/bot/contract";

import { createBotApp } from "./app";

// 最低客户端版本闸在 bot 的挂载（ADR-0319 §6，SIG-81）：闸本身的规则由 `@sigla/client-version` 测，这里只证「挂对了」。
// 集成项目在 vitest 配置里把闸关成 `off`，本文件按请求把它开回 testnet。
const ON = { ...env, CLIENT_VERSION_NETWORK: "testnet" };
const SELF = "https://bot.testnet.sigla.pro";

function send(path: string, init: RequestInit = {}): Promise<Response> {
  return Promise.resolve(createBotApp().request(`${SELF}${path}`, init, ON));
}

describe("bot 的最低客户端版本闸", () => {
  it("不带版本头 → 426，先于会话门；带合格版本头 → 放过闸到会话门（401）", async () => {
    const blocked = await send(`${BOT_API_BASE}/me`);
    expect(blocked.status).toBe(426);
    expect(await blocked.json()).toMatchObject({ error: "CLIENT_VERSION_UNSUPPORTED" });
    const passed = await send(`${BOT_API_BASE}/me`, {
      headers: { "X-Sigla-App-Version": "desktop/1.0.0" },
    });
    expect(passed.status).toBe(401);
  });

  it("WS 握手凭查询参数 sigla_app（放过后由 WS 路由自己回 426 UPGRADE_REQUIRED：没带 Upgrade 头）", async () => {
    const errorOf = async (path: string) =>
      ((await (await send(path)).json()) as { error?: string }).error;
    expect(await errorOf(`${BOT_SOCKET_PATH}?bot=b&ticket=t`)).toBe("CLIENT_VERSION_UNSUPPORTED");
    expect(await errorOf(`${BOT_SOCKET_PATH}?bot=b&ticket=t&sigla_app=ios%2F1.0.0`)).not.toBe(
      "CLIENT_VERSION_UNSUPPORTED",
    );
  });

  it("豁免：/version、OAuth 回调与 CIMD 文档、Telegram webhook、内部运维入口", async () => {
    for (const path of [
      "/version",
      BOT_OAUTH_CALLBACK_PATH,
      `${BOT_API_BASE}/connect/drive-picker`,
      `${BOT_API_BASE}/oauth/client-metadata.json`,
      `${BOT_API_BASE}/internal/computer-admin/u1`,
    ])
      expect((await send(path)).status, path).not.toBe(426);
    expect((await send(BOT_TELEGRAM_WEBHOOK_PATH, { method: "POST", body: "{}" })).status).not.toBe(
      426,
    );
  });
});
