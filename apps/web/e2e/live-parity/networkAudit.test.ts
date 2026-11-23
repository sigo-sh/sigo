import { describe, expect, it } from "vitest";

import {
  exchangeRequestIn,
  hasExpectedNetworkHost,
  hostnamesOf,
  missingNetworkMessage,
  readOnlyViolationMessage,
  wrongNetworkHost,
  wrongNetworkMessage,
} from "./networkAudit";

describe("exchangeRequestIn —— READ_ONLY_VIOLATION 判据", () => {
  it("认路径以 /exchange 结尾的写请求", () => {
    expect(
      exchangeRequestIn([
        { method: "POST", url: "https://api.hyperliquid-testnet.xyz/exchange" },
        { method: "GET", url: "https://api.hyperliquid-testnet.xyz/info" },
      ]),
    ).toEqual({ method: "POST", url: "https://api.hyperliquid-testnet.xyz/exchange" });
  });

  it("不认 /info 或名字里只是含 exchange 的路径", () => {
    expect(
      exchangeRequestIn([
        { method: "POST", url: "https://api.hyperliquid-testnet.xyz/info" },
        { method: "GET", url: "https://example.com/exchange-history" },
      ]),
    ).toBeUndefined();
  });

  it("非法 URL 不算写请求（不因解析失败误红）", () => {
    expect(exchangeRequestIn([{ method: "GET", url: "not a url" }])).toBeUndefined();
  });

  it("违规信息带 READ_ONLY_VIOLATION 前缀与具体请求", () => {
    expect(
      readOnlyViolationMessage("Sigla", {
        method: "POST",
        url: "https://api.hyperliquid-testnet.xyz/exchange",
      }),
    ).toBe(
      "READ_ONLY_VIOLATION: Sigla 匿名只读套件触发了 POST https://api.hyperliquid-testnet.xyz/exchange",
    );
  });
});

describe("hostnamesOf / wrongNetworkHost / hasExpectedNetworkHost —— ENVIRONMENT_MISMATCH 判据", () => {
  const hostnames = hostnamesOf(
    [
      { method: "GET", url: "https://api.hyperliquid-testnet.xyz/info" },
      { method: "GET", url: "not a url" },
    ],
    ["wss://api.hyperliquid-testnet.xyz/ws"],
  );

  it("同时收 HTTP 与 WS 的 host，非法 URL 跳过", () => {
    expect(hostnames).toEqual(["api.hyperliquid-testnet.xyz", "api.hyperliquid-testnet.xyz"]);
  });

  it("testnet 套件观测到 testnet host = 合规", () => {
    expect(wrongNetworkHost(hostnames, "testnet")).toBeUndefined();
    expect(hasExpectedNetworkHost(hostnames, "testnet")).toBe(true);
  });

  it("testnet 套件观测到 mainnet host = 串网", () => {
    const mixed = [...hostnames, "api.hyperliquid.xyz"];
    expect(wrongNetworkHost(mixed, "testnet")).toBe("api.hyperliquid.xyz");
    expect(wrongNetworkHost(mixed, "mainnet")).toBe("api.hyperliquid-testnet.xyz");
  });

  it("mainnet 套件认 app.hyperliquid.xyz 与 api-ui.hyperliquid.xyz", () => {
    expect(wrongNetworkHost(["app.hyperliquid.xyz", "api-ui.hyperliquid.xyz"], "mainnet")).toBe(
      undefined,
    );
  });

  it("默认口径只认三个 mainnet 主 host：官方参照页的其它 hyperliquid.xyz 子域不误伤", () => {
    expect(wrongNetworkHost([...hostnames, "rpc.hyperliquid.xyz"], "testnet")).toBeUndefined();
  });

  it("宽口径：testnet 套件打到任意 mainnet HL 子域 = 串网，网络中立的 stats-data 除外", () => {
    const policy = { anyMainnetHlSubdomain: true };
    expect(wrongNetworkHost([...hostnames, "rpc.hyperliquid.xyz"], "testnet", policy)).toBe(
      "rpc.hyperliquid.xyz",
    );
    expect(wrongNetworkHost([...hostnames, "hyperliquid.xyz"], "testnet", policy)).toBe(
      "hyperliquid.xyz",
    );
    expect(
      wrongNetworkHost([...hostnames, "stats-data.hyperliquid.xyz"], "testnet", policy),
    ).toBeUndefined();
    // testnet host 本身不会被 `.hyperliquid.xyz` 后缀误中
    expect(wrongNetworkHost(hostnames, "testnet", policy)).toBeUndefined();
  });

  it("foreignHosts：testnet 目标下打到 Sigla mainnet 后端 = 串网", () => {
    const policy = { foreignHosts: ["api.sigla.pro", "bot.sigla.pro"] };
    expect(wrongNetworkHost([...hostnames, "api.testnet.sigla.pro"], "testnet", policy)).toBe(
      undefined,
    );
    expect(wrongNetworkHost([...hostnames, "bot.sigla.pro"], "testnet", policy)).toBe(
      "bot.sigla.pro",
    );
  });

  it("一个目标网 host 都没观测到 = 没连上目标网", () => {
    expect(hasExpectedNetworkHost(["example.com"], "testnet")).toBe(false);
  });

  it("两条信息都带 ENVIRONMENT_MISMATCH 前缀", () => {
    expect(wrongNetworkMessage("Sigla", "testnet", "api.hyperliquid.xyz")).toBe(
      "ENVIRONMENT_MISMATCH: Sigla 在 testnet 读套件请求到了 api.hyperliquid.xyz",
    );
    expect(missingNetworkMessage("Sigla", "testnet")).toBe(
      "ENVIRONMENT_MISMATCH: Sigla 未观察到 Hyperliquid testnet 请求",
    );
  });
});
