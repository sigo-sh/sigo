import { describe, expect, it } from "vitest";

import {
  MAINNET_SITE_ORIGIN,
  TESTNET_SITE_ORIGIN,
  traderAddressFromProfileLink,
  traderProfileLink,
} from "./publicUserProfileLink";

const ADDRESS = "0x3b58A1D9000000000000000000000000000000A1";

describe("交易员页链接（ADR-0251）", () => {
  it("按站点生成小写地址链接，两个站点都可用", () => {
    expect(traderProfileLink(ADDRESS, TESTNET_SITE_ORIGIN)).toBe(
      `${TESTNET_SITE_ORIGIN}/traders/${ADDRESS.toLowerCase()}`,
    );
    expect(traderProfileLink(ADDRESS, MAINNET_SITE_ORIGIN)).toBe(
      `${MAINNET_SITE_ORIGIN}/traders/${ADDRESS.toLowerCase()}`,
    );
  });

  it("非法地址或未登记站点拒绝生成链接", () => {
    expect(() => traderProfileLink("0x9893", TESTNET_SITE_ORIGIN)).toThrow();
    expect(() => traderProfileLink(ADDRESS, "https://evil.example")).toThrow();
  });

  it("大小写不敏感解析完整地址", () => {
    expect(traderAddressFromProfileLink(`${MAINNET_SITE_ORIGIN}/traders/${ADDRESS}`)).toBe(
      ADDRESS.toLowerCase(),
    );
    expect(
      traderAddressFromProfileLink(`${TESTNET_SITE_ORIGIN}/traders/${ADDRESS.toLowerCase()}`),
    ).toBe(ADDRESS.toLowerCase());
  });

  it.each([
    `${MAINNET_SITE_ORIGIN}/traders/0x9893`,
    `${MAINNET_SITE_ORIGIN}/traders/${ADDRESS}/extra`,
    `${MAINNET_SITE_ORIGIN}/traders/${ADDRESS}?network=mainnet`,
    `${MAINNET_SITE_ORIGIN}/traders/${ADDRESS}#x`,
    `https://evil.example/traders/${ADDRESS}`,
    `http://testnet.sigla.pro/traders/${ADDRESS}`,
    `https://secret@sigla.pro/traders/${ADDRESS}`,
    "sigla://traders/0x3b58a1d9000000000000000000000000000000a1",
  ])("不可信或非法链接 %s 拒绝解析", (link) => {
    expect(traderAddressFromProfileLink(link)).toBeNull();
  });
});
