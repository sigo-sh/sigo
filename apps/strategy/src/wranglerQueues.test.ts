// 队列消费者配置不变量（SIG-90 / SIG-47）：wrangler 具名 env 不继承顶层 bindings，两网逐项比对。
import { describe, expect, it } from "vitest";

import { readWranglerConfig } from "../tests/testing/wranglerConfig";
import { isDeadLetterQueue } from "./routes/executionEvents";

const config = readWranglerConfig("wrangler.jsonc");

describe("apps/strategy 队列消费者", () => {
  it("两网都消费 kill switch 事件，且它的死信队列也有消费者（只留痕 + 告警，不重放、不再转死信）", () => {
    for (const [env, net] of [
      [config, "testnet"],
      [config.env?.mainnet ?? {}, "mainnet"],
    ] as const) {
      expect(env.queues?.consumers).toEqual([
        {
          queue: `sigla-execution-strategy-events-${net}`,
          max_batch_timeout: 1,
          max_retries: 5,
          dead_letter_queue: `sigla-execution-strategy-events-dlq-${net}`,
        },
        {
          queue: `sigla-execution-strategy-events-dlq-${net}`,
          max_batch_timeout: 1,
          max_retries: 0,
        },
      ]);
      expect(isDeadLetterQueue(`sigla-execution-strategy-events-dlq-${net}`)).toBe(true);
      expect(isDeadLetterQueue(`sigla-execution-strategy-events-${net}`)).toBe(false);
    }
  });
});
