import { describe, expect, it } from "vitest";

import { dmSecretBlockMessage } from "../dm/dmSecretScan";
import {
  AUTO_GROUP_MODERATION,
  groupAutoModAfterDenial,
  groupDuplicateKeyOf,
  groupRateBucketAt,
  groupRateBucketLimits,
  groupRateRetryAfterSeconds,
  groupSendDecisionOf,
  normalizeGroupDuplicateText,
  parseGroupModerationConfig,
  USER_GROUP_MODERATION,
  type GroupContentFacts,
  type GroupSendFacts,
} from "./groupSendRules";

const NOW = Date.parse("2026-11-11T12:00:00.000Z");
const MINUTE = 60_000;

function facts(overrides: Partial<GroupSendFacts> = {}): GroupSendFacts {
  return {
    role: "member",
    audience: "members",
    postPolicy: "everyone",
    archived: false,
    member: {
      role: "member",
      joinedAtMs: NOW - 60 * MINUTE,
      trustTier: "standard",
      timedOutUntilMs: null,
      suspended: false,
      termsAccepted: true,
    },
    slowModeSeconds: 0,
    channelLastSentAtMs: null,
    bucket: null,
    duplicateKey: null,
    duplicateAtMs: null,
    bodyKey: "body-key",
    hasAttachments: false,
    secretDetected: false,
    config: AUTO_GROUP_MODERATION,
    nowMs: NOW,
    ...overrides,
  };
}

describe("R1 资格：命中与豁免", () => {
  it("普通成员放行", () => {
    expect(groupSendDecisionOf(facts())).toMatchObject({ allowed: true, code: null });
  });

  it.each([
    ["归档群", { archived: true }, "GROUP_ARCHIVED"],
    ["非成员", { role: null }, "NOT_MEMBER"],
    ["公告频道里的普通成员", { audience: "staff" as const }, "NOT_MEMBER"],
    ["发言权只给 staff 的频道", { postPolicy: "staff" as const }, "CHANNEL_READ_ONLY"],
  ])("%s → %s", (_label, overrides, code) => {
    expect(groupSendDecisionOf(facts(overrides))).toMatchObject({ allowed: false, code });
  });

  it("社交撤权：成员被拒 SOCIAL_SUSPENDED，staff 同样被拒", () => {
    const suspended = {
      role: "member" as const,
      joinedAtMs: NOW - 60 * MINUTE,
      trustTier: "standard" as const,
      timedOutUntilMs: null,
      suspended: true,
      termsAccepted: true,
    };
    expect(groupSendDecisionOf(facts({ member: suspended }))).toMatchObject({
      code: "SOCIAL_SUSPENDED",
    });
    expect(
      groupSendDecisionOf(facts({ role: "admin", member: { ...suspended, role: "admin" } })),
    ).toMatchObject({ code: "SOCIAL_SUSPENDED" });
  });

  it("AutoMod 禁言：到期前 TIMED_OUT 带剩余秒数，到期后放行", () => {
    const muted = facts({
      member: {
        role: "member",
        joinedAtMs: NOW - 60 * MINUTE,
        trustTier: "standard",
        timedOutUntilMs: NOW + 90_000,
        suspended: false,
        termsAccepted: true,
      },
    });
    expect(groupSendDecisionOf(muted)).toMatchObject({
      allowed: false,
      code: "TIMED_OUT",
      retryAfterSeconds: 90,
    });
    const expired = facts({
      member: { ...muted.member!, timedOutUntilMs: NOW - 1 },
    });
    expect(groupSendDecisionOf(expired)).toMatchObject({ allowed: true });
  });

  it("未同意社区规则：TERMS_REQUIRED（staff 也不豁免）", () => {
    const member = facts().member!;
    expect(
      groupSendDecisionOf(facts({ member: { ...member, termsAccepted: false } })),
    ).toMatchObject({ code: "TERMS_REQUIRED" });
    expect(
      groupSendDecisionOf(
        facts({ role: "admin", member: { ...member, role: "admin", termsAccepted: false } }),
      ),
    ).toMatchObject({ code: "TERMS_REQUIRED" });
  });
});

describe("R2 入群冷静期：命中与豁免", () => {
  const newMember = facts({
    member: {
      role: "member",
      joinedAtMs: NOW - MINUTE,
      trustTier: "standard",
      timedOutUntilMs: null,
      suspended: false,
      termsAccepted: true,
    },
  });

  it("入群 1 分钟 → JOIN_COOLDOWN，剩余 540 秒", () => {
    expect(groupSendDecisionOf(newMember)).toMatchObject({
      allowed: false,
      code: "JOIN_COOLDOWN",
      retryAfterSeconds: 540,
    });
  });

  it("可信成员豁免", () => {
    expect(
      groupSendDecisionOf({
        ...newMember,
        member: { ...newMember.member!, trustTier: "verified" },
      }),
    ).toMatchObject({ allowed: true });
  });

  it("staff 豁免", () => {
    expect(
      groupSendDecisionOf({
        ...newMember,
        role: "moderator",
        member: { ...newMember.member!, role: "moderator" },
      }),
    ).toMatchObject({ allowed: true });
  });

  it("满 10 分钟放行", () => {
    expect(
      groupSendDecisionOf({
        ...newMember,
        nowMs: NOW + 9 * MINUTE,
      }),
    ).toMatchObject({ allowed: true });
  });
});

describe("R3 令牌桶：命中与豁免", () => {
  it("普通档满桶放行并扣一条（5 条 / 10 秒）", () => {
    const limits = groupRateBucketLimits(AUTO_GROUP_MODERATION, "standard");
    expect(limits).toEqual({ capacity: 5, refillPerSecond: 0.5 });
    expect(groupSendDecisionOf(facts()).bucket.tokens).toBe(4);
  });

  it("桶空 → RATE_LIMITED，剩余秒数按回填速率算", () => {
    const bucket = { tokens: 0.5, updatedAtMs: NOW };
    expect(groupSendDecisionOf(facts({ bucket }))).toMatchObject({
      allowed: false,
      code: "RATE_LIMITED",
      retryAfterSeconds: 1,
    });
  });

  it("等了 10 秒整桶回满", () => {
    const bucket = { tokens: 0, updatedAtMs: NOW - 10_000 };
    const decision = groupSendDecisionOf(facts({ bucket }));
    expect(decision.allowed).toBe(true);
    expect(decision.bucket.tokens).toBe(4);
  });

  it("新成员档容量 1 条 / 10 秒，发完立刻再发被拒", () => {
    const newTier = facts({
      member: { ...facts().member!, trustTier: "new" },
    });
    const first = groupSendDecisionOf(newTier);
    expect(first.allowed).toBe(true);
    expect(first.bucket.tokens).toBe(0);
    expect(
      groupSendDecisionOf({ ...newTier, bucket: first.bucket, bodyKey: "another" }),
    ).toMatchObject({ allowed: false, code: "RATE_LIMITED", retryAfterSeconds: 10 });
  });

  it("staff 豁免（桶空也放行）", () => {
    expect(
      groupSendDecisionOf(
        facts({
          role: "admin",
          member: { ...facts().member!, role: "admin" },
          bucket: { tokens: 0, updatedAtMs: NOW },
        }),
      ),
    ).toMatchObject({ allowed: true });
  });

  it("staff 桶空放行后桶不为负（落库 CHECK tokens >= 0，SIGLA-2331）", () => {
    const decision = groupSendDecisionOf(
      facts({
        role: "owner",
        member: { ...facts().member!, role: "owner" },
        bucket: { tokens: 0.3, updatedAtMs: NOW },
      }),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.bucket.tokens).toBe(0);
  });

  it("时钟回拨不让桶倒退", () => {
    const bucket = { tokens: 2, updatedAtMs: NOW + 5_000 };
    expect(groupRateBucketAt(bucket, { capacity: 5, refillPerSecond: 0.5 }, NOW)).toEqual(bucket);
  });

  it("回填不安全时至少等 1 秒", () => {
    expect(groupRateRetryAfterSeconds({ tokens: 0.999, updatedAtMs: NOW }, 100)).toBe(1);
  });
});

describe("R4 慢速模式：命中与豁免", () => {
  it("上一发 3 秒前、慢速 10 秒 → SLOW_MODE 剩余 7 秒", () => {
    expect(
      groupSendDecisionOf(facts({ slowModeSeconds: 10, channelLastSentAtMs: NOW - 3_000 })),
    ).toMatchObject({ allowed: false, code: "SLOW_MODE", retryAfterSeconds: 7 });
  });

  it("慢速 0 / 已过间隔 / staff → 放行", () => {
    expect(
      groupSendDecisionOf(facts({ slowModeSeconds: 0, channelLastSentAtMs: NOW - 1_000 })),
    ).toMatchObject({ allowed: true });
    expect(
      groupSendDecisionOf(facts({ slowModeSeconds: 10, channelLastSentAtMs: NOW - 11_000 })),
    ).toMatchObject({ allowed: true });
    expect(
      groupSendDecisionOf(
        facts({
          role: "moderator",
          member: { ...facts().member!, role: "moderator" },
          slowModeSeconds: 3_600,
          channelLastSentAtMs: NOW - 1_000,
        }),
      ),
    ).toMatchObject({ allowed: true });
  });
});

describe("R5 重复正文：命中与豁免", () => {
  const duplicate = {
    duplicateKey: groupDuplicateKeyOf("Hello world"),
    duplicateAtMs: NOW - 30_000,
  };

  it("同一归一化正文 30 秒内再发 → DUPLICATE 剩余 30 秒", () => {
    expect(
      groupSendDecisionOf(
        facts({ ...duplicate, bodyKey: groupDuplicateKeyOf("  hello   WORLD ") }),
      ),
    ).toMatchObject({ allowed: false, code: "DUPLICATE", retryAfterSeconds: 30 });
  });

  it("过了 60 秒 / 正文不同 / 纯图片（无正文指纹）/ staff → 放行", () => {
    const same = { ...duplicate, bodyKey: groupDuplicateKeyOf("Hello world") };
    expect(groupSendDecisionOf(facts({ ...same, nowMs: NOW + 31_000 }))).toMatchObject({
      allowed: true,
    });
    expect(
      groupSendDecisionOf(facts({ ...duplicate, bodyKey: groupDuplicateKeyOf("Hello mars") })),
    ).toMatchObject({ allowed: true });
    expect(groupSendDecisionOf(facts({ ...duplicate, bodyKey: null }))).toMatchObject({
      allowed: true,
    });
    expect(
      groupSendDecisionOf(
        facts({
          ...same,
          role: "owner",
          member: { ...facts().member!, role: "owner" },
        }),
      ),
    ).toMatchObject({ allowed: true });
  });

  it("归一化：NFKC / 大小写 / 空白折叠 / 首尾空白", () => {
    expect(normalizeGroupDuplicateText("  Ａ  b\n\tc ")).toBe("a b c");
    expect(groupDuplicateKeyOf("A b")).toBe(groupDuplicateKeyOf(" a   B "));
    expect(groupDuplicateKeyOf("a b")).not.toBe(groupDuplicateKeyOf("a c"));
  });
});

describe("R6 密钥：对所有人无豁免", () => {
  const phrase =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

  it("助记词强证据 → SECRET_DETECTED（owner 也拒）", () => {
    expect(dmSecretBlockMessage(phrase)).toBe(true);
    expect(
      groupSendDecisionOf(
        facts({
          role: "owner",
          member: { ...facts().member!, role: "owner" },
          secretDetected: true,
        }),
      ),
    ).toMatchObject({ allowed: false, code: "SECRET_DETECTED", retryAfterSeconds: null });
  });

  it("普通正文不命中", () => {
    expect(dmSecretBlockMessage("gm traders")).toBe(false);
    expect(groupSendDecisionOf(facts({ secretDetected: false }))).toMatchObject({ allowed: true });
  });
});

describe("R11 媒体档：新成员不能发图", () => {
  it("新成员带图 → MEDIA_NOT_ALLOWED；普通 / 可信带图放行", () => {
    expect(
      groupSendDecisionOf(
        facts({ hasAttachments: true, member: { ...facts().member!, trustTier: "new" } }),
      ),
    ).toMatchObject({ allowed: false, code: "MEDIA_NOT_ALLOWED" });
    expect(groupSendDecisionOf(facts({ hasAttachments: true }))).toMatchObject({ allowed: true });
    expect(
      groupSendDecisionOf(
        facts({ hasAttachments: true, member: { ...facts().member!, trustTier: "verified" } }),
      ),
    ).toMatchObject({ allowed: true });
  });
});

describe("R6–R10 正文规则（SIGLA-2303）", () => {
  const content = (overrides: Partial<GroupContentFacts> = {}): GroupContentFacts => ({
    links: [],
    linkWhitelist: ["hyperliquid.xyz"],
    addressDetected: false,
    platformBlockedTermHit: false,
    groupBlockedTermHit: false,
    mentions: [],
    secretDetected: false,
    ...overrides,
  });

  it("密钥无豁免；链接 / 地址 / 提及 / 屏蔽词按角色与信任档", () => {
    expect(
      groupSendDecisionOf(facts({ content: content({ secretDetected: true }) })),
    ).toMatchObject({
      code: "SECRET_DETECTED",
    });
    expect(
      groupSendDecisionOf(
        facts({
          content: content({ links: [{ start: 0, end: 20, href: "https://evil.com/x" }] }),
        }),
      ),
    ).toMatchObject({ code: "LINK_NOT_ALLOWED" });
    expect(
      groupSendDecisionOf(
        facts({
          content: content({ links: [{ start: 0, end: 29, href: "https://hyperliquid.xyz/x" }] }),
        }),
      ),
    ).toMatchObject({ allowed: true });
    // 新成员档连白名单链接也不能发。
    expect(
      groupSendDecisionOf(
        facts({
          member: { ...facts().member!, trustTier: "new" },
          content: content({ links: [{ start: 0, end: 29, href: "https://hyperliquid.xyz/x" }] }),
        }),
      ),
    ).toMatchObject({ code: "LINK_NOT_ALLOWED" });
    // admin 豁免链接与地址（owner 常是刚注册的新成员档，也照此豁免）。
    expect(
      groupSendDecisionOf(
        facts({
          role: "admin",
          member: { ...facts().member!, role: "admin", trustTier: "new" },
          content: content({
            links: [{ start: 0, end: 20, href: "https://evil.com/x" }],
            addressDetected: true,
          }),
        }),
      ),
    ).toMatchObject({ allowed: true });
    expect(
      groupSendDecisionOf(facts({ content: content({ addressDetected: true }) })),
    ).toMatchObject({ code: "ADDRESS_NOT_ALLOWED" });
    const six = Array.from({ length: 6 }, (_, index) => ({
      kind: "user" as const,
      start: index,
      end: index + 1,
      userId: `u${index}`,
    }));
    expect(groupSendDecisionOf(facts({ content: content({ mentions: six }) }))).toMatchObject({
      code: "TOO_MANY_MENTIONS",
    });
    expect(
      groupSendDecisionOf(
        facts({
          member: { ...facts().member!, trustTier: "new" },
          content: content({ mentions: six.slice(0, 2) }),
        }),
      ),
    ).toMatchObject({ code: "TOO_MANY_MENTIONS" });
    // 平台词表对 admin 也拦；群词表 admin 豁免。
    expect(
      groupSendDecisionOf(
        facts({ role: "admin", content: content({ platformBlockedTermHit: true }) }),
      ),
    ).toMatchObject({ code: "BLOCKED_TERM" });
    expect(
      groupSendDecisionOf(
        facts({ role: "admin", content: content({ groupBlockedTermHit: true }) }),
      ),
    ).toMatchObject({ allowed: true });
    expect(
      groupSendDecisionOf(facts({ content: content({ groupBlockedTermHit: true }) })),
    ).toMatchObject({ code: "BLOCKED_TERM" });
  });

  it("防突袭期间新加入的成员被拒 RAID_MODE；运营账号豁免", () => {
    expect(groupSendDecisionOf(facts({ raidRestricted: true }))).toMatchObject({
      code: "RAID_MODE",
    });
    expect(groupSendDecisionOf(facts({ raidRestricted: true, operator: true }))).toMatchObject({
      allowed: true,
    });
    expect(groupSendDecisionOf(facts({ raidRestricted: false }))).toMatchObject({ allowed: true });
  });
});

describe("AutoMod：1 分钟被拒 ≥ 5 次自动禁言 10 分钟", () => {
  it("第 5 次触发禁言并清零；窗口外的拒绝重新计数", () => {
    let counter = { windowStartedAtMs: null as number | null, count: 0 };
    for (let index = 1; index <= 4; index += 1) {
      const step = groupAutoModAfterDenial(counter, AUTO_GROUP_MODERATION, NOW + index);
      expect(step.mutedUntilMs).toBeNull();
      counter = step.counter;
    }
    const triggered = groupAutoModAfterDenial(counter, AUTO_GROUP_MODERATION, NOW + 5);
    expect(triggered.mutedUntilMs).toBe(NOW + 5 + 10 * MINUTE);
    expect(triggered.counter).toEqual({ windowStartedAtMs: null, count: 0 });

    const outside = groupAutoModAfterDenial(
      { windowStartedAtMs: NOW, count: 4 },
      AUTO_GROUP_MODERATION,
      NOW + 2 * MINUTE,
    );
    expect(outside.mutedUntilMs).toBeNull();
    expect(outside.counter).toEqual({ windowStartedAtMs: NOW + 2 * MINUTE, count: 1 });
  });
});

describe("配置解析", () => {
  it("缺项与坏值逐项退回默认；慢速不是档位退回默认", () => {
    expect(parseGroupModerationConfig(null, USER_GROUP_MODERATION)).toEqual(USER_GROUP_MODERATION);
    expect(
      parseGroupModerationConfig(
        { joinCooldownSeconds: 0, rateLimitMessages: -1, defaultSlowModeSeconds: 7 },
        AUTO_GROUP_MODERATION,
      ),
    ).toEqual({
      ...AUTO_GROUP_MODERATION,
      joinCooldownSeconds: 0,
      rateLimitMessages: AUTO_GROUP_MODERATION.rateLimitMessages,
      defaultSlowModeSeconds: AUTO_GROUP_MODERATION.defaultSlowModeSeconds,
    });
  });
});

describe("规则层性能（ADR-0282 §1：p99 ≤ 2 ms）", () => {
  it("一条典型正文（含密钥扫描）的 p99 不超过预算", () => {
    const body =
      "gm, BTC funding just flipped negative — anyone watching the 4h basis here? " +
      "https://app.hyperliquid.xyz/trade/BTC is where I track it.";
    const samples: number[] = [];
    const input = facts();
    for (let index = 0; index < 2_000; index += 1) {
      const started = performance.now();
      dmSecretBlockMessage(body);
      groupSendDecisionOf(input);
      samples.push(performance.now() - started);
    }
    samples.sort((a, b) => a - b);
    const p99 = samples[Math.floor(samples.length * 0.99)] ?? Number.POSITIVE_INFINITY;
    expect(p99).toBeLessThanOrEqual(2);
  });
});
