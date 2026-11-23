import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "jsonc-parser";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** 队列消费者配置（测试只读）。 */
export interface WranglerQueueConsumer {
  readonly queue: string;
  readonly max_batch_timeout?: number;
  readonly max_retries?: number;
  readonly dead_letter_queue?: string;
}

interface WranglerEnvConfig {
  readonly migrations?: readonly unknown[];
  readonly queues?: { readonly consumers?: readonly WranglerQueueConsumer[] };
}

export interface WranglerConfig extends WranglerEnvConfig {
  readonly env?: { readonly mainnet?: WranglerEnvConfig };
}

/** 读本包的 wrangler 配置（测试只读）。 */
export function readWranglerConfig(file: string): WranglerConfig {
  return parse(readFileSync(path.join(ROOT, file), "utf8")) as WranglerConfig;
}
