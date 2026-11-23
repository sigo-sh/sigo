import { describe, expect, it } from "vitest";

import {
  appendGroupLinkHost,
  GROUP_LINK_HOST_LIMIT,
  groupLinkEntitiesOf,
  groupLinkHostAllowed,
  groupLinkHostOf,
  groupTextOutsideLinks,
  isPlatformBlockedLinkHost,
  normalizeGroupLinkHost,
  PLATFORM_LINK_HOSTS,
  validatePlatformLinkHosts,
} from "./groupLinks";

describe("服务端链接抽取（表驱动）", () => {
  it.each([
    [
      "普通链接",
      "看这个 https://hyperliquid.xyz/leaderboard 不错",
      [{ start: 4, end: 39, href: "https://hyperliquid.xyz/leaderboard" }],
    ],
    [
      "句末标点不吞进链接",
      "see https://hyperliquid.xyz/a.",
      [{ start: 4, end: 29, href: "https://hyperliquid.xyz/a" }],
    ],
    [
      "主机大小写规范化、去默认端口",
      "HTTPS://Example.COM:443/Path?Q=1",
      [{ start: 0, end: 32, href: "https://example.com/Path?Q=1" }],
    ],
    ["裸域名不是链接（不可点）", "evil.com 和 evil[.]com", []],
    ["非 http(s) scheme 不是链接", "tg://join?invite=abc javascript:alert(1)", []],
    ["主机形状不合法整段当文字", "http://evil[.]com/x", []],
    [
      "userinfo 保留，主机取 @ 之后",
      "https://user@real.com/x",
      [{ start: 0, end: 23, href: "https://user@real.com/x" }],
    ],
  ])("%s", (_label, text, expected) => {
    expect(groupLinkEntitiesOf(text as string)).toEqual(expected);
  });

  it("白名单：同域与子域放行，黑名单恒拒（含子域）", () => {
    expect(groupLinkHostAllowed("docs.hyperliquid.xyz", PLATFORM_LINK_HOSTS)).toBe(true);
    expect(groupLinkHostAllowed("hyperliquid.xyz", PLATFORM_LINK_HOSTS)).toBe(true);
    expect(groupLinkHostAllowed("hyperliquid.xyz.evil.com", PLATFORM_LINK_HOSTS)).toBe(false);
    // 就算群白名单里被写进了短链，判定也恒拒。
    expect(groupLinkHostAllowed("bit.ly", ["bit.ly"])).toBe(false);
    expect(groupLinkHostAllowed("sub.t.me", ["t.me"])).toBe(false);
    expect(isPlatformBlockedLinkHost("discord.gg")).toBe(true);
  });

  it("平台白名单放行 Base 浏览器 basescan.org，不放行 basescan.io（SIGLA-2328）", () => {
    expect(groupLinkHostAllowed("basescan.org", PLATFORM_LINK_HOSTS)).toBe(true);
    expect(groupLinkHostAllowed("sepolia.basescan.org", PLATFORM_LINK_HOSTS)).toBe(true);
    expect(groupLinkHostAllowed("basescan.io", PLATFORM_LINK_HOSTS)).toBe(false);
  });

  it("运营保存平台白名单：规范化 / 去重 / 拒黑名单 / 坏值整份拒绝", () => {
    expect(validatePlatformLinkHosts([" Sigla.PRO ", "hyperliquid.xyz", "sigla.pro"])).toEqual({
      ok: true,
      hosts: ["sigla.pro", "hyperliquid.xyz"],
    });
    expect(validatePlatformLinkHosts(["bit.ly"])).toEqual({
      ok: false,
      error: "PLATFORM_BLOCKED_HOST",
    });
    expect(validatePlatformLinkHosts(["localhost"])).toEqual({
      ok: false,
      error: "INVALID_HOST",
    });
    expect(validatePlatformLinkHosts("sigla.pro")).toEqual({ ok: false, error: "INVALID_HOST" });
  });

  it("主机规范化拒收非法输入", () => {
    expect(normalizeGroupLinkHost(" *.Example.COM ")).toBe("example.com");
    expect(normalizeGroupLinkHost("example.com:8443")).toBe("example.com");
    expect(normalizeGroupLinkHost("localhost")).toBeNull();
    expect(normalizeGroupLinkHost("https://example.com")).toBeNull();
    expect(normalizeGroupLinkHost("bad_host.com")).toBeNull();
    expect(groupLinkHostOf("https://user@real.com:8443/x")).toBe("real.com");
  });

  it("群白名单只追加：重复 / 平台已有不重复加，黑名单拒", () => {
    expect(appendGroupLinkHost([], "docs.example.com")).toEqual({
      ok: true,
      hosts: ["docs.example.com"],
      added: true,
    });
    expect(appendGroupLinkHost(["docs.example.com"], "docs.example.com")).toMatchObject({
      added: false,
    });
    expect(appendGroupLinkHost([], "hyperliquid.xyz")).toMatchObject({ added: false });
    expect(appendGroupLinkHost([], "bit.ly")).toEqual({
      ok: false,
      error: "PLATFORM_BLOCKED_HOST",
    });
    expect(appendGroupLinkHost([], "not a host")).toEqual({ ok: false, error: "INVALID_HOST" });
  });

  it("群追加项上限 100（SIGLA-2329）：满了再加新域名拒，已在表里的仍按幂等回", () => {
    const full = Array.from({ length: GROUP_LINK_HOST_LIMIT }, (_, i) => `h${i}.example.com`);
    expect(appendGroupLinkHost(full, "new.example.com")).toEqual({
      ok: false,
      error: "TOO_MANY_HOSTS",
    });
    expect(appendGroupLinkHost(full, "h0.example.com")).toMatchObject({ ok: true, added: false });
    expect(appendGroupLinkHost(full.slice(1), "new.example.com")).toMatchObject({ added: true });
  });

  it("链接区间之外的正文：链接整段变空格（交易哈希不误判私钥）", () => {
    const text = "tx https://etherscan.io/tx/0xabc done";
    const links = groupLinkEntitiesOf(text);
    const [link] = links;
    expect(link).toBeDefined();
    expect(groupTextOutsideLinks(text, links)).toBe(
      "tx " + " ".repeat(link!.end - link!.start) + " done",
    );
  });
});
