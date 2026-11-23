/**
 * nightly 召回段的 eval 专用 DO（SIGLA-2021）：Workflow 里没有 SQLite，生产回读索引（FTS5 + bm25）只能跑在 DO 的 SQLite 上。
 * 🔒 只在 staging 绑定（`RECALL_EVAL`，生产不绑）；不是所有者 DO，不碰任何用户的线程与凭证。DO 名 = 快照哈希，一份快照一个实例：
 * 首次 `prepare` 从 KV 读快照、核哈希、灌索引，之后每晚复用（灌到一半被驱逐会按行数核对后重灌）。
 */
import { DurableObject } from "cloudflare:workers";

import type { Env } from "../bindings";
import type { EvalThreadSearchOutcome } from "./evalThreadSearch";
import type { RecallPrepared } from "./nightly";
import { RecallIndex } from "./recallIndex";
import { readRecallSnapshot } from "./recallSnapshot";

export class RecallEvalIndex extends DurableObject<Env> {
  private index: Promise<RecallIndex> | null = null;

  async prepare(): Promise<RecallPrepared> {
    return (await this.load()).prepared;
  }

  /** `nonces` = 调用方按序给的 untrusted 包装 nonce（函数过不了 RPC）。 */
  async search(
    input: unknown,
    now: number,
    nonces: readonly string[],
  ): Promise<EvalThreadSearchOutcome> {
    const index = await this.load();
    let next = 0;
    return index.search(input, {
      now,
      nonce: () => nonces[next++] ?? `recall${String(next)}`,
    });
  }

  private load() {
    this.index ??= readRecallSnapshot(this.env.BOT_CONFIG)
      .then((snapshot) => RecallIndex.open(this.ctx.storage, snapshot))
      .catch((error: unknown) => {
        this.index = null;
        throw error;
      });
    return this.index;
  }
}
