import { describe, expect, it, vi } from "vitest";

import {
  ClientVersionUnsupportedError,
  installClientVersionTransport,
  type ClientVersionTransportTarget,
} from "./transport";

class FakeSocket {
  static readonly OPEN = 1;
  readonly url: string;
  readonly protocols: string[] | undefined;
  constructor(url: string | URL, protocols?: string[]) {
    this.url = String(url);
    this.protocols = protocols;
  }
}

function setup(respond: (request: Request) => Response = () => Response.json({ ok: true })) {
  const seen: Request[] = [];
  const target: ClientVersionTransportTarget = {
    fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(
        typeof input === "string" ? new URL(input, "https://testnet.sigla.pro") : input,
        init,
      );
      seen.push(request);
      return respond(request);
    }),
    WebSocket: FakeSocket as never,
    location: { href: "https://testnet.sigla.pro/en/trade", origin: "https://testnet.sigla.pro" },
  };
  const onUnsupported = vi.fn();
  const uninstall = installClientVersionTransport({
    appVersion: { platform: "ios", version: "1.2.0" },
    origins: [undefined, "https://bot.testnet.sigla.pro", "not a url"],
    onUnsupported,
    target,
  });
  return { target, seen, onUnsupported, uninstall };
}

describe("installClientVersionTransport", () => {
  it("给自家 origin（含同源相对路径）带头；第三方与匿名公开读端不带", async () => {
    const { target, seen } = setup();
    await target.fetch("/api/user/v1/me", { headers: { Authorization: "Bearer t" } });
    await target.fetch(new Request("https://bot.testnet.sigla.pro/v1/me", { method: "POST" }));
    await target.fetch("https://api.hyperliquid-testnet.xyz/info");
    await target.fetch("/api/prediction/v1/trending");
    expect(seen.map((request) => request.headers.get("X-Sigla-App-Version"))).toEqual([
      "ios/1.2.0",
      "ios/1.2.0",
      null,
      null,
    ]);
    // 原有头与方法不丢
    expect(seen[0]?.headers.get("Authorization")).toBe("Bearer t");
    expect(seen[1]?.method).toBe("POST");
  });

  it("认出 426 CLIENT_VERSION_UNSUPPORTED → 回调一次，之后自家请求不再发出", async () => {
    const { target, seen, onUnsupported } = setup((request) =>
      request.url.endsWith("/old")
        ? Response.json(
            { error: "CLIENT_VERSION_UNSUPPORTED", platform: "ios", minVersion: "1.3.0" },
            { status: 426 },
          )
        : Response.json({ ok: true }),
    );
    const response = await target.fetch("https://bot.testnet.sigla.pro/v1/old");
    expect(response.status).toBe(426);
    expect(await response.json()).toMatchObject({ minVersion: "1.3.0" });
    expect(onUnsupported).toHaveBeenCalledWith({
      error: "CLIENT_VERSION_UNSUPPORTED",
      platform: "ios",
      minVersion: "1.3.0",
    });
    await expect(target.fetch("/api/user/v1/me")).rejects.toBeInstanceOf(
      ClientVersionUnsupportedError,
    );
    // 第三方照常
    await target.fetch("https://api.hyperliquid-testnet.xyz/info");
    expect(seen).toHaveLength(2);
    expect(onUnsupported).toHaveBeenCalledTimes(1);
  });

  it("WS 升级语义的 426 UPGRADE_REQUIRED 不算", async () => {
    const { target, onUnsupported } = setup(() =>
      Response.json({ error: "UPGRADE_REQUIRED" }, { status: 426 }),
    );
    await target.fetch("/api/social/v1/ws");
    expect(onUnsupported).not.toHaveBeenCalled();
  });

  it("WS 握手 URL 带 sigla_app；第三方 WS 原样", () => {
    const { target } = setup();
    const Socket = target.WebSocket as unknown as typeof FakeSocket;
    const bot = new Socket("wss://bot.testnet.sigla.pro/v1/ws?bot=b1&ticket=t", ["p"]);
    expect(new URL(bot.url).searchParams.get("sigla_app")).toBe("ios/1.2.0");
    expect(new URL(bot.url).searchParams.get("ticket")).toBe("t");
    expect(bot.protocols).toEqual(["p"]);
    expect(bot).toBeInstanceOf(FakeSocket);
    const hl = new Socket("wss://api.hyperliquid-testnet.xyz/ws");
    expect(hl.url).toBe("wss://api.hyperliquid-testnet.xyz/ws");
  });

  it("已拒之后自家 WS 不再握手（构造即抛），第三方 WS 照常", async () => {
    const { target } = setup(() =>
      Response.json(
        { error: "CLIENT_VERSION_UNSUPPORTED", platform: "ios", minVersion: "1.3.0" },
        { status: 426 },
      ),
    );
    const Socket = target.WebSocket as unknown as typeof FakeSocket;
    await target.fetch("/api/user/v1/me");
    expect(() => new Socket("wss://bot.testnet.sigla.pro/v1/ws")).toThrow(
      ClientVersionUnsupportedError,
    );
    expect(new Socket("wss://api.hyperliquid-testnet.xyz/ws").url).toBe(
      "wss://api.hyperliquid-testnet.xyz/ws",
    );
  });

  it("卸载还原全局", () => {
    const { target, uninstall } = setup();
    uninstall();
    expect(target.WebSocket).toBe(FakeSocket);
  });
});
