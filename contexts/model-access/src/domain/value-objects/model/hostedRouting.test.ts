import { describe, expect, it } from "vitest";

import { DEFAULT_HOSTED_ROUTES, hostedRouteKey, hostedRoutesOf } from "./hostedRouting";

const PRO = { provider: "deepseek", modelId: "deepseek-v4-pro" };
const FLASH = { provider: "deepseek", modelId: "deepseek-flash" };
const ZDR_FLASH = { provider: "openrouter", modelId: "deepseek/deepseek-v4.1-flash" };
const ZDR_SONNET = { provider: "openrouter", modelId: "anthropic/claude-sonnet-5.5" };
const GO_FLASH = { provider: "opencode_go", modelId: "deepseek-v4.1-flash" };

describe("hostedRoutesOf（KV hostedModels，逐档位 × 用途 fail-closed 用缺省）", () => {
  it("缺省：standard 档三格首选 OpenCode Go 的 deepseek-v4.1-flash、DeepSeek 直连 flash 后备（ADR-0312 §1）；premium 档首选 v4-pro、flash 兜底；premium 压缩只用 flash（ADR-0242 §8）", () => {
    expect(hostedRoutesOf(null)).toEqual(DEFAULT_HOSTED_ROUTES);
    expect(DEFAULT_HOSTED_ROUTES.standard).toEqual({
      chat: [GO_FLASH, FLASH],
      routine: [GO_FLASH, FLASH],
      compaction: [GO_FLASH, FLASH],
      no_training: [ZDR_FLASH],
    });
    expect(DEFAULT_HOSTED_ROUTES.premium).toEqual({
      chat: [PRO, FLASH],
      routine: [PRO, FLASH],
      compaction: [FLASH],
      no_training: [ZDR_FLASH],
    });
  });

  it("compaction 同其他用途逐格可覆盖、非法回落缺省", () => {
    expect(hostedRoutesOf({ v: 1, compaction: [PRO] }).standard.compaction).toEqual([PRO]);
    expect(hostedRoutesOf({ v: 1, premium: { compaction: [] } }).premium.compaction).toEqual([
      FLASH,
    ]);
  });

  it("合法覆盖只换那一格：顶层 = standard 档，premium 另起一节", () => {
    const routes = hostedRoutesOf({ v: 1, routine: [PRO], premium: { chat: [FLASH] } });
    expect(routes.standard.routine).toEqual([PRO]);
    expect(routes.standard.chat).toEqual(DEFAULT_HOSTED_ROUTES.standard.chat);
    expect(routes.premium.chat).toEqual([FLASH]);
    expect(routes.premium.routine).toEqual(DEFAULT_HOSTED_ROUTES.premium.routine);
  });

  it.each([
    ["读失败", undefined],
    ["版本不对", { v: 2, routine: [PRO] }],
    ["不在白名单", { v: 1, routine: [{ provider: "deepseek", modelId: "gpt-9" }] }],
    ["空表", { v: 1, routine: [] }],
    ["多余字段", { v: 1, routine: [{ ...PRO, x: 1 }] }],
    ["premium 不是对象", { v: 1, routine: [], premium: [PRO] }],
    // 在白名单但托管无价（无静态价、无影子价）：放行会每次 `hosted_cost_unpriced` 不扣额度（ADR-0312 §3）
    [
      "白名单内但托管无价",
      { v: 1, routine: [{ provider: "opencode_go", modelId: "deepseek-v4-pro" }] },
    ],
    [
      "无价候选混在有价候选里",
      { v: 1, routine: [FLASH, { provider: "opencode_go", modelId: "glm-5.1" }] },
    ],
    // 只剩 Go：没配中转的部署（mainnet 未开 / 本地）Go 被跳过后无候选，托管 Run 全挂（ADR-0312 §4 直连兜底恒在）
    ["只有 OpenCode Go 候选", { v: 1, routine: [GO_FLASH] }],
  ])("%s → 缺省", (_label, raw) => {
    expect(hostedRoutesOf(raw).standard.routine).toEqual(DEFAULT_HOSTED_ROUTES.standard.routine);
  });

  it("影子价有价的 Go 候选可经 KV 覆盖", () => {
    expect(hostedRoutesOf({ v: 1, premium: { chat: [GO_FLASH, PRO] } }).premium.chat).toEqual([
      GO_FLASH,
      PRO,
    ]);
  });

  it("premium 一格非法不连累 standard 的合法覆盖", () => {
    const routes = hostedRoutesOf({ v: 1, chat: [PRO], premium: { chat: [] } });
    expect(routes.standard.chat).toEqual([PRO]);
    expect(routes.premium.chat).toEqual(DEFAULT_HOSTED_ROUTES.premium.chat);
  });

  it("no_training（ADR-0299 §5）：可覆盖，但候选必须全是不训练的模型，混进 DeepSeek 直连即回落缺省", () => {
    expect(hostedRoutesOf({ v: 1, no_training: [ZDR_SONNET] }).standard.no_training).toEqual([
      ZDR_SONNET,
    ]);
    expect(
      hostedRoutesOf({ v: 1, premium: { no_training: [ZDR_SONNET, FLASH] } }).premium.no_training,
    ).toEqual([ZDR_FLASH]);
  });

  it("hostedRouteKey：要不可训练内容的 bot 的 chat / routine 走 no_training，压缩照旧", () => {
    expect(hostedRouteKey("chat", true)).toBe("no_training");
    expect(hostedRouteKey("routine", true)).toBe("no_training");
    expect(hostedRouteKey("compaction", true)).toBe("compaction");
    expect(hostedRouteKey("chat", false)).toBe("chat");
  });
});
