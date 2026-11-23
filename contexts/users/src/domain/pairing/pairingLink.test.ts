import { describe, expect, it } from "vitest";

import { parsePairingLink } from "./pairingLink";

const ID = "A".repeat(20) + "b-_" + "9".repeat(20);
const ORIGINS = ["https://sigla.pro", "https://testnet.sigla.pro"];

describe("parsePairingLink", () => {
  it("认二维码里的 https 配对链接", () => {
    expect(parsePairingLink(`https://testnet.sigla.pro/pair/${ID}`, ORIGINS)).toEqual({
      kind: "pairing",
      pairingId: ID,
    });
  });

  it("认 App 自定义 scheme 深链（universal link 落到 App 后的形态）", () => {
    expect(parsePairingLink(`sigla://pair/${ID}`, ORIGINS)).toEqual({
      kind: "pairing",
      pairingId: ID,
    });
  });

  it("别的域名、伪装子域、http 一律不是 Sigla 登录码", () => {
    for (const raw of [
      `https://evil.example/pair/${ID}`,
      `https://sigla.pro.evil.example/pair/${ID}`,
      `http://sigla.pro/pair/${ID}`,
      "WIFI:S:home;T:WPA;P:secret;;",
      "",
    ])
      expect(parsePairingLink(raw, ORIGINS)).toEqual({ kind: "not-sigla" });
  });

  it("Sigla 域名但 pairingId 形状不对 / 多余路径 / 带 query 当无效码", () => {
    for (const raw of [
      "https://sigla.pro/pair/short",
      `https://sigla.pro/pair/${ID}/extra`,
      `https://sigla.pro/pair/${ID}?x=1`,
      "https://sigla.pro/trade",
    ])
      expect(parsePairingLink(raw, ORIGINS)).toEqual({ kind: "invalid" });
  });
});
