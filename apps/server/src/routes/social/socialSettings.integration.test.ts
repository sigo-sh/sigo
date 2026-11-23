/// <reference types="@cloudflare/vitest-pool-workers/types" />
// SOCIAL_DB 0002 `social_settings`（SIGLA-2133）：无行 = 全默认、改值只动本次列、
// 非法枚举先被用例拒绝再被库 CHECK 兜底。跑在真 D1（workerd）上，经 `@sigla/social/server` 门读写。
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  acceptCommunityTerms,
  createD1SocialSettingsRepository,
  readSocialSettings,
  SocialSettingsError,
  updateSocialSettings,
  writeSocialSuspension,
} from "@sigla/social/server";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展，不生成运行时 namespace
  namespace Cloudflare {
    interface Env {
      SOCIAL_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const AT = "2026-11-08T00:00:00.000Z";
const NOW = Date.parse(AT);
const db = () => env.SOCIAL_DB;
const store = () => createD1SocialSettingsRepository(db().withSession("first-primary"));

function row(userId: string) {
  return db()
    .prepare(
      "SELECT dm_policy, read_receipts, dm_push_preview, group_invite_policy, community_terms_accepted_at, community_terms_version, social_suspended_at, social_suspended_until, updated_at FROM social_settings WHERE user_id = ?",
    )
    .bind(userId)
    .first();
}

beforeAll(async () => {
  await applyD1Migrations(db(), env.SOCIAL_TEST_MIGRATIONS);
});

beforeEach(async () => {
  await db().prepare("DELETE FROM social_settings").run();
});

describe("社交设置的默认值", () => {
  it("没有行 = 全默认，且读不产生行", async () => {
    expect(await readSocialSettings(store(), "user-a")).toEqual({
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
    expect(await row("user-a")).toBeNull();
  });
});

describe("改社交设置", () => {
  it("只写本次传了的列，其余取库默认值", async () => {
    const updated = await updateSocialSettings(store(), "user-a", { dmPolicy: "following" }, NOW);
    expect(updated).toMatchObject({
      dmPolicy: "following",
      readReceipts: true,
      dmPushPreview: true,
      groupInvitePolicy: "everyone",
      updatedAt: AT,
    });
    expect(await row("user-a")).toEqual({
      dm_policy: "following",
      read_receipts: 1,
      dm_push_preview: 1,
      group_invite_policy: "everyone",
      community_terms_accepted_at: null,
      community_terms_version: null,
      social_suspended_at: null,
      social_suspended_until: null,
      updated_at: AT,
    });
  });

  it("第二次只改另一列，先前写的值保留", async () => {
    await updateSocialSettings(store(), "user-a", { dmPolicy: "nobody" }, NOW);
    await updateSocialSettings(store(), "user-a", { dmPushPreview: false }, NOW);
    expect(await readSocialSettings(store(), "user-a")).toMatchObject({
      dmPolicy: "nobody",
      dmPushPreview: false,
      readReceipts: true,
    });
  });

  it("每个用户各一行，互不影响", async () => {
    await updateSocialSettings(store(), "user-a", { dmPolicy: "nobody" }, NOW);
    expect((await readSocialSettings(store(), "user-b")).dmPolicy).toBe("everyone");
  });
});

describe("非法值拒绝", () => {
  it("用例在写库前拒绝已去掉的 mutuals，不产生行", async () => {
    await expect(
      updateSocialSettings(store(), "user-a", { dmPolicy: "mutuals" as never }, NOW),
    ).rejects.toBeInstanceOf(SocialSettingsError);
    await expect(
      updateSocialSettings(store(), "user-a", { groupInvitePolicy: "mutuals" as never }, NOW),
    ).rejects.toBeInstanceOf(SocialSettingsError);
    expect(await row("user-a")).toBeNull();
  });

  it("绕过用例直写，库 CHECK 仍拒绝非法枚举", async () => {
    const insert = (column: string, value: unknown) =>
      db()
        .prepare(
          `INSERT INTO social_settings(user_id, ${column}, updated_at) VALUES ('user-a', ?, ?)`,
        )
        .bind(value, AT)
        .run();
    await expect(insert("dm_policy", "mutuals")).rejects.toThrow(/CHECK/);
    await expect(insert("group_invite_policy", "mutuals")).rejects.toThrow(/CHECK/);
    await expect(insert("read_receipts", 2)).rejects.toThrow(/CHECK/);
    await expect(insert("dm_push_preview", 2)).rejects.toThrow(/CHECK/);
  });
});

describe("合规列（ADR-0282 §8，SIGLA-2287）", () => {
  it("同意社区规则成对写时刻与版本，不动用户设置", async () => {
    await updateSocialSettings(store(), "user-a", { dmPolicy: "nobody" }, NOW);
    await acceptCommunityTerms(store(), "user-a", NOW);
    expect(await row("user-a")).toMatchObject({
      dm_policy: "nobody",
      community_terms_accepted_at: AT,
      community_terms_version: 1,
    });
  });

  it("社交撤权成对写时刻与到期，恢复成对清空", async () => {
    await writeSocialSuspension(store(), "user-a", true, NOW);
    expect(await row("user-a")).toMatchObject({
      social_suspended_at: AT,
      social_suspended_until: null,
    });
    await writeSocialSuspension(store(), "user-a", false, NOW);
    expect(await row("user-a")).toMatchObject({
      social_suspended_at: null,
      social_suspended_until: null,
    });
  });
});
