// Spot Token Links（SIGLA-1268）——经包根测显示名 → 官方 More Info 外链组。
import { describe, expect, it } from "vitest";

import { spotTokenLinks } from "../index";

describe("spotTokenLinks —— 镜像官方前端 displayName → 项目方外链组", () => {
  it("PURR 只命中 x", () => {
    expect(spotTokenLinks("PURR")).toEqual({ x: "https://x.com/Hypurr" });
  });

  it("USDT 命中 x + website", () => {
    expect(spotTokenLinks("USDT")).toEqual({
      x: "https://x.com/USDT0_to",
      website: "https://usdt0.to/",
    });
  });

  it("BTC（testnet L1 名 UNIT 的显示名）命中 x + website", () => {
    expect(spotTokenLinks("BTC")).toEqual({
      x: "https://x.com/unitxyz",
      website: "https://hyperunit.xyz/",
    });
  });

  it("HYPE 未命中官方表 → undefined", () => {
    expect(spotTokenLinks("HYPE")).toBeUndefined();
  });

  it("2Z 的显示名键是纯数字开头字符串，仍可命中", () => {
    expect(spotTokenLinks("2Z")).toEqual({
      x: "https://x.com/unitxyz",
      website: "https://hyperunit.xyz/",
    });
  });

  it("USDH 的官方值带非法 scheme 以外的脏数据仍会被链接出口校验兜底（尾随空格可被 URL 解析容忍）", () => {
    expect(spotTokenLinks("USDH")).toEqual({
      x: "https://x.com/nativemarkets",
      website: "https://www.nativemarkets.com ",
      telegram: "https://t.me/nativemarkets",
    });
  });
});
