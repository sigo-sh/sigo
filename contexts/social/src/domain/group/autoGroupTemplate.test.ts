import { describe, expect, it } from "vitest";

import {
  AUTO_GROUP_TEMPLATE_FIELDS,
  autoGroupOverriddenFieldIds,
  BUILT_IN_AUTO_GROUP_TEMPLATES,
  effectiveAutoGroupTemplate,
  parseAutoGroupOverrides,
  parseAutoGroupOverridesInput,
  parseAutoGroupTemplate,
  setAutoGroupOverrideField,
  validateAutoGroupTemplateBody,
} from "./autoGroupTemplate";

describe("自动群模板（ADR-0280 §6）", () => {
  it("D1 正文按 kind + 版本解析；形状不对 = null", () => {
    expect(
      parseAutoGroupTemplate(
        "asset",
        3,
        JSON.stringify({
          defaultChannelName: "general",
          staffChannelName: "staff",
          rules: "Be nice.",
        }),
      ),
    ).toEqual({
      kind: "asset",
      version: 3,
      defaultChannelName: "general",
      staffChannelName: "staff",
      rules: "Be nice.",
      // 旧模板行没有审核字段 / 两张表：按自动群默认值补齐（ADR-0282 §2 的默认值）。
      moderation: BUILT_IN_AUTO_GROUP_TEMPLATES.asset.moderation,
      linkHosts: [],
      blockedTerms: [],
    });
    expect(parseAutoGroupTemplate("asset", 3, "{")).toBeNull();
    expect(parseAutoGroupTemplate("asset", 3, JSON.stringify({ rules: "x" }))).toBeNull();
  });

  it("单群覆盖逐项盖掉模板，没覆盖的项跟随模板；坏覆盖项丢掉", () => {
    const template = BUILT_IN_AUTO_GROUP_TEMPLATES.asset;
    const overrides = parseAutoGroupOverrides(
      JSON.stringify({ rules: "Hot group: slow mode on.", staffChannelName: "" }),
    );
    expect(overrides).toEqual({ rules: "Hot group: slow mode on." });
    expect(effectiveAutoGroupTemplate(template, overrides)).toEqual({
      ...template,
      rules: "Hot group: slow mode on.",
    });
    expect(effectiveAutoGroupTemplate(template, parseAutoGroupOverrides(null))).toEqual(template);
  });

  it("运营保存模板：坏字段整份拒绝，不静默回退", () => {
    const ok = validateAutoGroupTemplateBody("outcome", {
      defaultChannelName: "general",
      staffChannelName: "staff",
      rules: "Be nice.",
      moderation: { rateLimitMessages: 9 },
    });
    expect(ok).toMatchObject({
      ok: true,
      template: { kind: "outcome", version: 0, moderation: { rateLimitMessages: 9 } },
    });
    expect(
      validateAutoGroupTemplateBody("asset", {
        defaultChannelName: "",
        staffChannelName: "staff",
        rules: "x",
      }),
    ).toEqual({ ok: false, error: "INVALID_CHANNEL_NAME" });
    expect(
      validateAutoGroupTemplateBody("asset", {
        defaultChannelName: "general",
        staffChannelName: "staff",
        rules: "x".repeat(4_001),
      }),
    ).toEqual({ ok: false, error: "INVALID_RULES" });
    expect(
      validateAutoGroupTemplateBody("asset", {
        defaultChannelName: "general",
        staffChannelName: "staff",
        rules: "x",
        moderation: { rateLimitMessages: 0 },
      }),
    ).toEqual({ ok: false, error: "INVALID_MODERATION" });
  });

  it("单群覆盖只冻结显式给过的审核字段", () => {
    expect(parseAutoGroupOverridesInput({ moderation: { rateLimitMessages: 9 } })).toEqual({
      ok: true,
      overrides: { moderation: { rateLimitMessages: 9 } },
    });
    expect(parseAutoGroupOverridesInput({ rules: "" })).toEqual({
      ok: false,
      error: "INVALID_RULES",
    });
    expect(parseAutoGroupOverridesInput({ moderation: { rateLimitMessages: 0 } })).toEqual({
      ok: false,
      error: "INVALID_MODERATION",
    });
  });

  it("部分覆盖只冻结给过的字段，不被补成整份覆盖（SIGLA-2346 复核 SIGLA-2314）", () => {
    const overrides = parseAutoGroupOverrides(
      JSON.stringify({ moderation: { joinCooldownSeconds: 1_800, rateLimitMessages: 0 } }),
    );
    // 坏值（0 不在 1–100）丢掉，没给的字段不出现。
    expect(overrides).toEqual({ moderation: { joinCooldownSeconds: 1_800 } });
    const template = {
      ...BUILT_IN_AUTO_GROUP_TEMPLATES.asset,
      moderation: { ...BUILT_IN_AUTO_GROUP_TEMPLATES.asset.moderation, rateLimitMessages: 9 },
    };
    // 模板之后改了限速，没覆盖限速的群照样跟随。
    expect(effectiveAutoGroupTemplate(template, overrides).moderation).toMatchObject({
      joinCooldownSeconds: 1_800,
      rateLimitMessages: 9,
    });
  });

  it("模板字段目录 16 项；单群覆盖逐字段写 / 清，组合字段整项一起", () => {
    expect(AUTO_GROUP_TEMPLATE_FIELDS).toHaveLength(16);
    const set = setAutoGroupOverrideField({}, "mentionLimit", {
      mentionLimit: 3,
      newMemberMentionLimit: 1,
    });
    expect(set).toEqual({
      ok: true,
      overrides: { moderation: { mentionLimit: 3, newMemberMentionLimit: 1 } },
    });
    if (!set.ok) return;
    const withHosts = setAutoGroupOverrideField(set.overrides, "linkHosts", {
      linkHosts: ["CoinGlass.com", "coinglass.com", "tradingview.com"],
    });
    expect(withHosts).toMatchObject({
      ok: true,
      overrides: { linkHosts: ["coinglass.com", "tradingview.com"] },
    });
    if (!withHosts.ok) return;
    expect(autoGroupOverriddenFieldIds(withHosts.overrides)).toEqual(["mentionLimit", "linkHosts"]);
    const cleared = setAutoGroupOverrideField(withHosts.overrides, "mentionLimit", null);
    expect(cleared).toEqual({
      ok: true,
      overrides: { linkHosts: ["coinglass.com", "tradingview.com"] },
    });
    // 缺组成键 / 坏值 / 平台黑名单域名 / 不认识的字段整次拒绝。
    expect(setAutoGroupOverrideField({}, "mentionLimit", { mentionLimit: 3 })).toEqual({
      ok: false,
      error: "INVALID_MODERATION",
    });
    expect(setAutoGroupOverrideField({}, "autoHoldReports", { autoHoldReports: 0 })).toEqual({
      ok: false,
      error: "INVALID_MODERATION",
    });
    expect(setAutoGroupOverrideField({}, "linkHosts", { linkHosts: ["t.me"] })).toEqual({
      ok: false,
      error: "INVALID_LINK_HOSTS",
    });
    expect(setAutoGroupOverrideField({}, "nope", { nope: 1 })).toEqual({
      ok: false,
      error: "UNKNOWN_FIELD",
    });
  });

  it("模板正文带自动群的链接白名单与屏蔽词，坏值整份拒绝", () => {
    const base = { defaultChannelName: "general", staffChannelName: "staff", rules: "x" };
    expect(
      validateAutoGroupTemplateBody("outcome", {
        ...base,
        blockedTerms: ["guaranteed win", "fixed match*"],
      }),
    ).toMatchObject({
      ok: true,
      template: { blockedTerms: ["guaranteed win", "fixed match*"], linkHosts: [] },
    });
    expect(validateAutoGroupTemplateBody("asset", { ...base, linkHosts: ["bit.ly"] })).toEqual({
      ok: false,
      error: "INVALID_LINK_HOSTS",
    });
    expect(validateAutoGroupTemplateBody("asset", { ...base, blockedTerms: ["*"] })).toEqual({
      ok: false,
      error: "INVALID_BLOCKED_TERMS",
    });
  });
});
