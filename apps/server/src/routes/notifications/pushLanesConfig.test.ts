import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

// 推送两车道的部署配置闸（ADR-0330 §4，SIG-131）：两个 env 各两条 consumer、各带死信；生产方（server / bot / strategy）
// 只绑两条车道，没有旧的单条推送 Queue。过渡期另挂旧单队列的 consumer（SIG-52 review #3），全部 Worker 发新版且旧队列排空后删。
// 按 wrangler 的 env 继承规则解析（queues 不继承）。
interface QueueConfig {
  queues: {
    producers?: { binding: string; queue: string }[];
    consumers?: {
      queue: string;
      max_retries?: number;
      max_concurrency?: number;
      dead_letter_queue?: string;
    }[];
  };
}

function read(app: string, env?: string): QueueConfig {
  const config = fileURLToPath(new URL(`../../../../${app}/wrangler.jsonc`, import.meta.url));
  return unstable_readConfig(env === undefined ? { config } : { config, env });
}

const NETWORKS = [
  ["testnet", undefined],
  ["mainnet", "mainnet"],
] as const;

describe("推送两车道（ADR-0330 §4）", () => {
  it.each(NETWORKS)(
    "%s：server 两条车道 consumer 各带死信、重试 5 次；txn 不设并发上限，social 设上限；过渡期旧队列 consumer 在末尾",
    (net, env) => {
      const { consumers } = read("server", env).queues;
      expect(consumers).toEqual([
        expect.objectContaining({
          queue: `sigla-push-txn-${net}`,
          max_retries: 5,
          dead_letter_queue: `sigla-push-txn-dlq-${net}`,
        }),
        expect.objectContaining({
          queue: `sigla-push-social-${net}`,
          max_retries: 5,
          dead_letter_queue: `sigla-push-social-dlq-${net}`,
        }),
        expect.objectContaining({ queue: `sigla-push-${net}`, max_retries: 5 }),
      ]);
      expect(consumers?.[0]?.max_concurrency).toBeUndefined();
      expect(consumers?.[1]?.max_concurrency).toBeGreaterThan(1);
    },
  );

  it.each(NETWORKS)(
    "%s：生产方只绑两条车道，没有旧 PUSH_QUEUE / NOTIFICATION_QUEUE",
    (net, env) => {
      for (const app of ["server", "bot", "strategy"]) {
        expect(read(app, env).queues.producers).toEqual([
          { binding: "PUSH_TXN_QUEUE", queue: `sigla-push-txn-${net}` },
          { binding: "PUSH_SOCIAL_QUEUE", queue: `sigla-push-social-${net}` },
        ]);
      }
    },
  );
});
