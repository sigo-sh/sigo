import type { ContextAnchor } from "@sigla/agent-harness";
import { isoTime } from "@sigla/do-sqlite";

import type { RepositoryContext } from "../context";

type AnchorRow = {
  anchor_prompt_tokens: number | null;
  anchor_estimate_tokens: number | null;
  anchor_provider: string | null;
  anchor_model_id: string | null;
};

/**
 * `bot_context_budget`（SIGLA-2006，ADR-0242 §6）：每 bot 的 anchor 与 `context_overflow` 标记。anchor 只在拿到回报时覆盖写（调用失败
 * 不更新），只收 user 来源 Run 的回报——由调用方守；这里只管落盘。
 */
export class ContextBudgetRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  anchor(botId: string): ContextAnchor | null {
    const [row] = this.ctx.storage.sql
      .exec<AnchorRow>(
        `SELECT anchor_prompt_tokens, anchor_estimate_tokens, anchor_provider, anchor_model_id
         FROM bot_context_budget WHERE bot_id = ?`,
        botId,
      )
      .toArray();
    if (
      row === undefined ||
      row.anchor_prompt_tokens === null ||
      row.anchor_estimate_tokens === null ||
      row.anchor_provider === null ||
      row.anchor_model_id === null
    ) {
      return null;
    }
    return {
      promptTokens: row.anchor_prompt_tokens,
      estimateTokens: row.anchor_estimate_tokens,
      provider: row.anchor_provider,
      modelId: row.anchor_model_id,
    };
  }

  /** 覆盖写 anchor：`anchor` 的 provider / model 是实际回报这次调用的故障切换候选。 */
  recordAnchor(botId: string, runId: string, anchor: ContextAnchor): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_context_budget (bot_id, anchor_prompt_tokens, anchor_estimate_tokens, anchor_provider,
         anchor_model_id, anchor_run_id, anchor_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (bot_id) DO UPDATE SET anchor_prompt_tokens = excluded.anchor_prompt_tokens,
         anchor_estimate_tokens = excluded.anchor_estimate_tokens, anchor_provider = excluded.anchor_provider,
         anchor_model_id = excluded.anchor_model_id, anchor_run_id = excluded.anchor_run_id,
         anchor_at = excluded.anchor_at`,
      botId,
      anchor.promptTokens,
      anchor.estimateTokens,
      anchor.provider,
      anchor.modelId,
      runId,
      isoTime(this.ctx.now()),
    );
  }

  /** 撞过 `context_overflow`：记下时刻（已有标记保留最早那次）。下一次 Run 首调前强制同步压缩，压缩完成后 {@link clearOverflow}。 */
  markOverflow(botId: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_context_budget (bot_id, overflow_at) VALUES (?, ?)
       ON CONFLICT (bot_id) DO UPDATE SET overflow_at = COALESCE(overflow_at, excluded.overflow_at)`,
      botId,
      isoTime(this.ctx.now()),
    );
  }

  /** 待消费的溢出标记时刻；null = 没有。 */
  overflowMarkedAt(botId: string): string | null {
    const [row] = this.ctx.storage.sql
      .exec<{ overflow_at: string | null }>(
        "SELECT overflow_at FROM bot_context_budget WHERE bot_id = ?",
        botId,
      )
      .toArray();
    return row?.overflow_at ?? null;
  }

  /** 压缩完成（搬家成功，含降级）：溢出标记已消费，清掉（SIGLA-2010）。 */
  clearOverflow(botId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_context_budget SET overflow_at = NULL WHERE bot_id = ?",
      botId,
    );
  }

  /** 摘要又失败了一次（后台用尽重试 / 硬路径降级）：回连续失败次数（v31）。 */
  recordCompactionFailure(botId: string): number {
    return this.ctx.storage.sql
      .exec<{ compaction_failures: number }>(
        `INSERT INTO bot_context_budget (bot_id, compaction_failures) VALUES (?, 1)
         ON CONFLICT (bot_id) DO UPDATE SET compaction_failures = compaction_failures + 1
         RETURNING compaction_failures`,
        botId,
      )
      .one().compaction_failures;
  }

  /** 摘要成功一次：连续失败清零。 */
  clearCompactionFailures(botId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_context_budget SET compaction_failures = 0 WHERE bot_id = ?",
      botId,
    );
  }
}
