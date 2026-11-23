import { afterEach, describe, expect, it, vi } from "vitest";

import { platformRuntime } from "../../boot/platformRuntime";
import {
  knownApiOrigins,
  siglaApiOrigin,
  siglaBotOrigin,
  siglaExecutionOrigin,
  siglaStrategyOrigin,
  siglaWebOrigin,
} from "./siglaOrigins";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  platformRuntime.network.switchNetwork("testnet");
});

describe("siglaOrigins（ADR-0209）", () => {
  it("按当前网络从常量表选 API / Bot / strategy / web origin，四者同一套环境", () => {
    platformRuntime.network.switchNetwork("testnet");
    expect(siglaApiOrigin()).toBe("https://api.testnet.sigla.pro");
    expect(siglaBotOrigin()).toBe("https://bot.testnet.sigla.pro");
    expect(siglaStrategyOrigin()).toBe("https://strategy.testnet.sigla.pro");
    expect(siglaExecutionOrigin()).toBe("https://execution.testnet.sigla.pro");
    expect(siglaWebOrigin()).toBe("https://testnet.sigla.pro");
    platformRuntime.network.switchNetwork("mainnet");
    expect(siglaApiOrigin()).toBe("https://api.sigla.pro");
    expect(siglaBotOrigin()).toBe("https://bot.sigla.pro");
    expect(siglaStrategyOrigin()).toBe("https://strategy.sigla.pro");
    expect(siglaExecutionOrigin()).toBe("https://execution.sigla.pro");
    expect(siglaWebOrigin()).toBe("https://sigla.pro");
  });

  it("dev 档：覆盖值生效且只取 origin，并进入会话清理清单", () => {
    vi.stubEnv("EXPO_PUBLIC_SIGLA_API_BASE_URL", "http://127.0.0.1:8787/api");
    vi.stubEnv("EXPO_PUBLIC_SIGLA_BOT_BASE_URL", "http://127.0.0.1:8788");
    vi.stubEnv("EXPO_PUBLIC_SIGLA_STRATEGY_BASE_URL", "http://127.0.0.1:8789/");
    expect(siglaApiOrigin()).toBe("http://127.0.0.1:8787");
    expect(siglaBotOrigin()).toBe("http://127.0.0.1:8788");
    expect(siglaStrategyOrigin()).toBe("http://127.0.0.1:8789");
    expect(knownApiOrigins()).toEqual([
      "https://api.testnet.sigla.pro",
      "https://api.sigla.pro",
      "http://127.0.0.1:8787",
    ]);
  });

  it("dev 档：覆盖值非法 ⇒ 当场抛，不静默回落", () => {
    vi.stubEnv("EXPO_PUBLIC_SIGLA_API_BASE_URL", "127.0.0.1:8787");
    expect(() => siglaApiOrigin()).toThrow(/EXPO_PUBLIC_SIGLA_API_BASE_URL/);
  });

  it("release 档：覆盖值一律不读，烧不进正式包", () => {
    vi.stubGlobal("__DEV__", false);
    vi.stubEnv("EXPO_PUBLIC_SIGLA_API_BASE_URL", "http://127.0.0.1:8787");
    vi.stubEnv("EXPO_PUBLIC_SIGLA_BOT_BASE_URL", "http://127.0.0.1:8788");
    vi.stubEnv("EXPO_PUBLIC_SIGLA_STRATEGY_BASE_URL", "http://127.0.0.1:8789");
    expect(siglaApiOrigin()).toBe("https://api.testnet.sigla.pro");
    expect(siglaBotOrigin()).toBe("https://bot.testnet.sigla.pro");
    expect(siglaStrategyOrigin()).toBe("https://strategy.testnet.sigla.pro");
    expect(knownApiOrigins()).toEqual(["https://api.testnet.sigla.pro", "https://api.sigla.pro"]);
  });
});
