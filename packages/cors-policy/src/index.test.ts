import { describe, expect, it } from "vitest";

import { isAllowedOrigin, parseSiglaEnv } from "./index";

describe("parseSiglaEnv", () => {
  it.each(["local", "staging", "production"])("认 %s", (value) => {
    expect(parseSiglaEnv(value)).toBe(value);
  });

  it.each([undefined, "", "testnet", "mainnet", "Production", 1])(
    "其余（%s）一律 undefined",
    (value) => {
      expect(parseSiglaEnv(value)).toBeUndefined();
    },
  );
});

describe("isAllowedOrigin", () => {
  it("production：只认 sigla.pro 与桌面壳，永不放行 loopback", () => {
    expect(isAllowedOrigin("production", "https://sigla.pro")).toBe(true);
    expect(isAllowedOrigin("production", "app://sigla")).toBe(true);
    expect(isAllowedOrigin("production", "https://testnet.sigla.pro")).toBe(false);
    expect(isAllowedOrigin("production", "http://localhost:7001")).toBe(false);
    expect(isAllowedOrigin("production", "http://127.0.0.1:7001")).toBe(false);
  });

  it("staging：testnet 站点 + 桌面壳 + 任意端口 loopback，不认生产站点", () => {
    expect(isAllowedOrigin("staging", "https://testnet.sigla.pro")).toBe(true);
    expect(isAllowedOrigin("staging", "app://sigla")).toBe(true);
    expect(isAllowedOrigin("staging", "http://localhost:7001")).toBe(true);
    expect(isAllowedOrigin("staging", "http://localhost:51234")).toBe(true);
    expect(isAllowedOrigin("staging", "http://127.0.0.1:5174")).toBe(true);
    expect(isAllowedOrigin("staging", "http://localhost")).toBe(true);
    expect(isAllowedOrigin("staging", "https://sigla.pro")).toBe(false);
  });

  it("local：loopback + 桌面壳，不认线上站点", () => {
    expect(isAllowedOrigin("local", "http://localhost:7001")).toBe(true);
    expect(isAllowedOrigin("local", "app://sigla")).toBe(true);
    expect(isAllowedOrigin("local", "https://testnet.sigla.pro")).toBe(false);
  });

  it.each([
    "http://localhost.evil.com",
    "http://localhost:7001.evil.com",
    "http://evil.com",
    "https://localhost:7001",
    "http://localhost:7001/",
    "http://user@localhost:7001",
    "http://127.0.0.2:7001",
    "null",
    "",
  ])("loopback 伪装 / 非法串 %s 一律拒", (origin) => {
    expect(isAllowedOrigin("staging", origin)).toBe(false);
  });

  it("环境缺失或非法：fail-closed", () => {
    expect(isAllowedOrigin(undefined, "https://sigla.pro")).toBe(false);
    expect(isAllowedOrigin(parseSiglaEnv("testnet"), "http://localhost:7001")).toBe(false);
  });
});
