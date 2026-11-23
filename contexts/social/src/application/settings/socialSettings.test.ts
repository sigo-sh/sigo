import { describe, expect, it } from "vitest";

import type { UserId } from "../../domain/social.types";
import {
  COMMUNITY_TERMS_VERSION,
  DEFAULT_SOCIAL_SETTINGS,
  hasAcceptedCommunityTerms,
  isSocialSuspended,
  type SocialSettings,
} from "../../domain/socialSettings";
import {
  acceptCommunityTerms,
  readSocialSettings,
  SocialSettingsError,
  updateSocialSettings,
  writeSocialSuspension,
  type SocialSettingsStore,
  type SocialSettingsUpdate,
} from "./socialSettings";

const NOW = Date.parse("2026-11-08T00:00:00.000Z");
const AT = "2026-11-08T00:00:00.000Z";

/** 内存假仓储：与 D1 适配器同一契约（无行 = null，按 patch 合并写）。 */
function createMemoryStore(): SocialSettingsStore & { rows: Map<UserId, SocialSettings> } {
  const rows = new Map<UserId, SocialSettings>();
  return {
    rows,
    async load(userId) {
      return rows.get(userId) ?? null;
    },
    async save(userId, update: SocialSettingsUpdate, now) {
      const current = rows.get(userId) ?? { userId, ...DEFAULT_SOCIAL_SETTINGS };
      const { communityTerms, socialSuspension, ...plain } = update;
      rows.set(userId, {
        ...current,
        ...plain,
        ...(communityTerms && {
          communityTermsAcceptedAt: communityTerms.acceptedAt,
          communityTermsVersion: communityTerms.version,
        }),
        ...(socialSuspension !== undefined && {
          socialSuspendedAt: socialSuspension?.at ?? null,
          socialSuspendedUntil: socialSuspension?.until ?? null,
        }),
        updatedAt: now,
      });
    },
  };
}

describe("读社交设置", () => {
  it("没有行 = 全默认：三档 everyone、已读回执与推送预览开", async () => {
    const store = createMemoryStore();
    expect(await readSocialSettings(store, "user-a")).toEqual({
      userId: "user-a",
      dmPolicy: "everyone",
      readReceipts: true,
      dmPushPreview: true,
      groupInvitePolicy: "everyone",
      communityTermsAcceptedAt: null,
      communityTermsVersion: null,
      socialSuspendedAt: null,
      socialSuspendedUntil: null,
      updatedAt: null,
    });
    expect(store.rows.size).toBe(0);
  });
});

describe("改社交设置", () => {
  it("只写本次传了的项，其余保持原值", async () => {
    const store = createMemoryStore();
    await updateSocialSettings(
      store,
      "user-a",
      { dmPolicy: "following", readReceipts: false },
      NOW,
    );
    expect(await readSocialSettings(store, "user-a")).toEqual({
      userId: "user-a",
      dmPolicy: "following",
      readReceipts: false,
      dmPushPreview: true,
      groupInvitePolicy: "everyone",
      communityTermsAcceptedAt: null,
      communityTermsVersion: null,
      socialSuspendedAt: null,
      socialSuspendedUntil: null,
      updatedAt: AT,
    });

    await updateSocialSettings(store, "user-a", { groupInvitePolicy: "nobody" }, NOW);
    expect(await readSocialSettings(store, "user-a")).toMatchObject({
      dmPolicy: "following",
      readReceipts: false,
      groupInvitePolicy: "nobody",
    });
  });

  it("每个用户各一行，互不影响", async () => {
    const store = createMemoryStore();
    await updateSocialSettings(store, "user-a", { dmPolicy: "nobody" }, NOW);
    expect((await readSocialSettings(store, "user-b")).dmPolicy).toBe("everyone");
  });

  it("空 patch 不落行", async () => {
    const store = createMemoryStore();
    await updateSocialSettings(store, "user-a", {}, NOW);
    expect(store.rows.size).toBe(0);
  });

  it("写入前拒绝非法枚举（mutuals 已从私信策略去掉）", async () => {
    const store = createMemoryStore();
    await expect(
      updateSocialSettings(store, "user-a", { dmPolicy: "mutuals" as never }, NOW),
    ).rejects.toBeInstanceOf(SocialSettingsError);
    await expect(
      updateSocialSettings(store, "user-a", { groupInvitePolicy: "mutuals" as never }, NOW),
    ).rejects.toBeInstanceOf(SocialSettingsError);
    expect(store.rows.size).toBe(0);
  });
});

describe("社区规则同意（ADR-0282 §8）", () => {
  it("同意即记下时刻与当前规则版本；再次同意保留最早那次", async () => {
    const store = createMemoryStore();
    expect(hasAcceptedCommunityTerms(await readSocialSettings(store, "user-a"))).toBe(false);

    const accepted = await acceptCommunityTerms(store, "user-a", NOW);
    expect(accepted).toMatchObject({ communityTermsAcceptedAt: AT, communityTermsVersion: 1 });
    expect(hasAcceptedCommunityTerms(accepted)).toBe(true);

    const again = await acceptCommunityTerms(store, "user-a", NOW + 60_000);
    expect(again.communityTermsAcceptedAt).toBe(AT);
  });

  it("同意的是旧版本规则 = 未同意当前版本", () => {
    const settings: SocialSettings = {
      userId: "user-a",
      ...DEFAULT_SOCIAL_SETTINGS,
      communityTermsAcceptedAt: AT,
      communityTermsVersion: COMMUNITY_TERMS_VERSION - 1,
    };
    expect(hasAcceptedCommunityTerms(settings)).toBe(false);
  });
});

describe("社交撤权（ADR-0282 §8）", () => {
  it("撤权写时刻、无期限；恢复清空", async () => {
    const store = createMemoryStore();
    const suspended = await writeSocialSuspension(store, "user-a", true, NOW);
    expect(suspended).toMatchObject({ socialSuspendedAt: AT, socialSuspendedUntil: null });
    expect(isSocialSuspended(suspended)).toBe(true);

    const restored = await writeSocialSuspension(store, "user-a", false, NOW);
    expect(restored.socialSuspendedAt).toBeNull();
    expect(isSocialSuspended(restored)).toBe(false);
  });

  it("带到期的撤权到期即失效，到期前后按时刻判（SIGLA-2345）", async () => {
    const store = createMemoryStore();
    const until = new Date(NOW + 86_400_000).toISOString();
    const suspended = await writeSocialSuspension(store, "user-a", true, NOW, until);
    expect(suspended).toMatchObject({ socialSuspendedAt: AT, socialSuspendedUntil: until });
    expect(isSocialSuspended(suspended, NOW + 86_400_000 - 1)).toBe(true);
    expect(isSocialSuspended(suspended, NOW + 86_400_000)).toBe(false);
  });

  it("上一次撤权已到期时重新撤权，换新的起点与期限；生效中的撤权不被覆盖", async () => {
    const store = createMemoryStore();
    await writeSocialSuspension(store, "user-a", true, NOW, new Date(NOW + 1_000).toISOString());
    const later = NOW + 10_000;
    const until = new Date(later + 86_400_000).toISOString();
    const again = await writeSocialSuspension(store, "user-a", true, later, until);
    expect(again).toMatchObject({
      socialSuspendedAt: new Date(later).toISOString(),
      socialSuspendedUntil: until,
    });
    const kept = await writeSocialSuspension(store, "user-a", true, later + 1, null);
    expect(kept.socialSuspendedUntil).toBe(until);
  });
});
