import { describe, expect, it } from "vitest";

import policyFile from "../policy.json";
import releasesFile from "../releases.json";
import { parseClientVersionPolicy, type ClientVersionPolicy } from "./policy";
import {
  checkPolicyWindow,
  parseClientReleases,
  supportWindowCeiling,
  type ClientRelease,
} from "./releases";

const SHA = "a".repeat(40);
const NOW = new Date("2026-12-31T00:00:00Z");

function release(version: string, date: string): ClientRelease {
  return { platform: "ios", version, date, sha: SHA, network: "testnet" };
}

function policyWith(iosTestnet: string, emergency?: string): ClientVersionPolicy {
  return {
    mainnet: { ios: "0.0.0", android: "0.0.0", desktop: "0.0.0" },
    testnet: { ios: iosTestnet, android: "0.0.0", desktop: "0.0.0" },
    ...(emergency === undefined ? {} : { emergency: { reason: emergency } }),
  };
}

describe("supportWindowCeiling：最近 2 个版本或 45 天，取长", () => {
  it("「2 个版本」更长：45 天前及更早里最新的版本比第 2 新的还新时，线最高到第 2 新", () => {
    // 三个版本都早于 45 天：45 天那条给 1.3.0，「最近 2 个」给 1.2.0，取较旧 = 1.2.0
    const releases = [
      release("1.1.0", "2026-09-01"),
      release("1.2.0", "2026-10-01"),
      release("1.3.0", "2026-11-01"),
    ];
    expect(supportWindowCeiling(releases, "testnet", "ios", NOW)).toBe("1.2.0");
    expect(checkPolicyWindow(policyWith("1.2.0"), releases, NOW)).toEqual([]);
    expect(checkPolicyWindow(policyWith("1.3.0"), releases, NOW)).toHaveLength(1);
  });

  it("「45 天」更长：45 天内发了好几版时，线最高到 45 天前那时的最新版", () => {
    // 2026-11-16 是 NOW 前 45 天：1.1.0 是 45 天前及更早里最新的；最近 2 个给 1.4.0，取较旧 = 1.1.0
    const releases = [
      release("1.0.0", "2026-10-01"),
      release("1.1.0", "2026-11-16"),
      release("1.2.0", "2026-11-17"),
      release("1.3.0", "2026-12-01"),
      release("1.4.0", "2026-12-20"),
      release("1.5.0", "2026-12-30"),
    ];
    expect(supportWindowCeiling(releases, "testnet", "ios", NOW)).toBe("1.1.0");
    expect(checkPolicyWindow(policyWith("1.1.0"), releases, NOW)).toEqual([]);
    expect(checkPolicyWindow(policyWith("1.2.0"), releases, NOW)).toHaveLength(1);
  });

  it("只有 1 个版本时线最高到它；没有发布记录 = 无约束", () => {
    expect(supportWindowCeiling([release("1.0.0", "2026-12-30")], "testnet", "ios", NOW)).toBe(
      "1.0.0",
    );
    expect(supportWindowCeiling([], "testnet", "ios", NOW)).toBeNull();
    expect(
      supportWindowCeiling([release("1.0.0", "2026-12-30")], "mainnet", "ios", NOW),
    ).toBeNull();
  });

  it("越界仅在写了 emergency.reason 时放行", () => {
    const releases = [release("1.0.0", "2026-12-01"), release("1.1.0", "2026-12-20")];
    expect(checkPolicyWindow(policyWith("1.1.0"), releases, NOW)).toHaveLength(1);
    expect(checkPolicyWindow(policyWith("1.1.0", "1.0.0 签名回归"), releases, NOW)).toEqual([]);
  });

  it("同网同平台版本重复不再算红（同版本可连发多包，ADR-0368）", () => {
    const releases = [release("1.0.0", "2026-12-01"), release("1.0.0", "2026-12-20")];
    expect(checkPolicyWindow(policyWith("0.0.0"), releases, NOW)).toEqual([]);
    expect(supportWindowCeiling(releases, "testnet", "ios", NOW)).toBe("1.0.0");
  });
});

describe("parse", () => {
  it("policy 拼错 / 缺平台 / 空 emergency 都抛", () => {
    expect(() => parseClientVersionPolicy({ testnet: {}, mainnet: {} })).toThrow();
    expect(() =>
      parseClientVersionPolicy({ ...policyWith("1.0.0"), emergency: { reason: " " } }),
    ).toThrow();
    expect(() => parseClientVersionPolicy({ ...policyWith("1.0.0"), staging: {} })).toThrow();
  });

  it("releases 条目缺字段 / sha 不是 40 位都抛", () => {
    expect(() => parseClientReleases([])).toThrow();
    expect(() =>
      parseClientReleases({ releases: [{ ...release("1.0.0", "2026-12-01"), sha: "abc" }] }),
    ).toThrow();
    expect(() =>
      parseClientReleases({ releases: [{ ...release("1.0.0", "2026-12-01"), network: "x" }] }),
    ).toThrow();
  });
});

// CI 闸（ADR-0319 §6，落地修订 ADR-0357 / 0368）：仓库里那两份真文件——policy.json 不越支持窗口；releases.json 同版本可多条。
describe("仓库的 policy.json × releases.json", () => {
  it("下限在支持窗口内", () => {
    const policy = parseClientVersionPolicy(policyFile);
    const releases = parseClientReleases(releasesFile);
    expect(checkPolicyWindow(policy, releases, new Date())).toEqual([]);
  });
});
