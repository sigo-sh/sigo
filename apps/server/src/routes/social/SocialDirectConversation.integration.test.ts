/// <reference types="@cloudflare/vitest-pool-workers/types" />
// SocialDirectConversation DO 骨架（SIGLA-1922）：真 workerd 里构造即跑完 schema 迁移，健康检查读得到同步头。
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { CHANNEL_SCHEMA_MIGRATIONS } from "@sigla/social/server";

// 首次唤醒要在 workerd 里冷加载整个 Worker 模块（本机实测 ~7s，load ≈ 650–800 / 12 核时 > 30 s，SIGLA-2321），超过 vitest 默认 5s。
// 超时只当挂死探测，与 integration 项目的 testTimeout 对齐。
const COLD_START_TIMEOUT_MS = 60_000;
// 冷加载只付一次、放进 beforeAll：别的文件由 beforeEach 的重置吃掉冷启动，本文件没有，冷启动原本全算进第一个用例
// （load ≈ 200 / 12 核实测整文件 75–97 s、第一个用例撞 60 s）。预热用独立实例名，不碰被测实例的「构造即迁移」。
const WARMUP_TIMEOUT_MS = 120_000;

describe("SocialDirectConversation", () => {
  beforeAll(async () => {
    await env.SOCIAL_DIRECT_CONVERSATION.getByName("01JS1G1A1922000000000000ZZ").health();
  }, WARMUP_TIMEOUT_MS);

  it(
    "构造即应用最新 schema，健康检查返回初始同步头",
    async () => {
      const channel = env.SOCIAL_DIRECT_CONVERSATION.getByName("01JS1G1A1922000000000000AA");
      expect(await channel.health()).toEqual({
        schemaVersion: CHANNEL_SCHEMA_MIGRATIONS.length,
        head: { version: 0, resetVersion: 0, lastSeq: 0 },
      });
    },
    COLD_START_TIMEOUT_MS,
  );

  it(
    "同一实例重复健康检查不重复迁移",
    async () => {
      const channel = env.SOCIAL_DIRECT_CONVERSATION.getByName("01JS1G1A1922000000000000AB");
      await channel.health();
      expect((await channel.health()).schemaVersion).toBe(CHANNEL_SCHEMA_MIGRATIONS.length);
    },
    COLD_START_TIMEOUT_MS,
  );
});
