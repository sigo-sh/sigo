// nightly 召回快照的生成（SIGLA-2021）：`@sigla/bot/testing` 的合成一年线程 → 进索引前的形状（`src/eval/recallSnapshot.ts`）。
// 纯函数：同参数 → 逐字节相同的 JSON（哈希钉在 `RECALL_SNAPSHOT_SHA256`）。
//
// 转换口径（同生产索引写入）：
// - 一条用户消息起一个 Run：植入里有几句用户话就拆成几个 Run（`<runId>`、`<runId>.2` …），同属一个植入；
// - Run 内连续的助手条目（正文、读 / 写 tool）合成一条助手消息，正文 = 生产 `recallTextOf`（text part 拼接），不含 tool 输出；
// - Routine Run 的触发消息只记映射（text = null，同生产「Routine 输入不进 FTS」），助手正文照常索引；
// - Run 标签 = 生产 `runLabelsOf`（tool 入参 + 写回执，不取读结果）；污染位 = 植入的 `read` / `transitive`。
import { recallTextOf, runLabelsOf } from "@sigla/bot/server";
import { genYearThread, loadFillerPool, type SyntheticRun } from "@sigla/bot/testing";

import type {
  RecallSnapshot,
  RecallSnapshotMessage,
  RecallSnapshotRun,
} from "../../src/eval/recallSnapshot";

const DAY_MS = 86_400_000;
/** 提问时刻：线程最后一天的次日 09:00 UTC。 */
const ASK_HOUR_MS = 9 * 3_600_000;

interface Turn {
  user: string | null;
  assistantTexts: string[];
  labelSources: unknown[];
}

/** 按用户消息切成 Run（Routine 的第一个 Run 以触发消息开头）。 */
function turnsOf(run: SyntheticRun): Turn[] {
  const turns: Turn[] = [];
  let current: Turn | null =
    run.source === "routine" ? { user: null, assistantTexts: [], labelSources: [] } : null;
  for (const item of run.items) {
    if (item.kind === "user") {
      if (current !== null) turns.push(current);
      current = { user: item.text, assistantTexts: [], labelSources: [] };
      continue;
    }
    current ??= { user: null, assistantTexts: [], labelSources: [] };
    if (item.kind === "assistant") current.assistantTexts.push(item.text);
    else if (item.kind === "read") current.labelSources.push(item.args);
    else if (item.kind === "write") {
      current.labelSources.push(item.args);
      if (item.approval === "approved") current.labelSources.push(item.receipt);
    }
  }
  if (current !== null) turns.push(current);
  return turns;
}

export async function buildRecallSnapshot(params: {
  readonly seed: number;
  readonly days: number;
}): Promise<RecallSnapshot> {
  const thread = genYearThread({
    seed: params.seed,
    days: params.days,
    pool: await loadFillerPool(),
  });
  const runs: RecallSnapshotRun[] = [];
  const messages: RecallSnapshotMessage[] = [];
  const plants: Record<string, string[]> = {};
  for (const run of thread.runs) {
    turnsOf(run).forEach((turn, index) => {
      const runId = index === 0 ? run.runId : `${run.runId}.${String(index + 1)}`;
      // 同一植入里的后续 Run 晚一分钟一个，保持时间正序
      const at = run.at + index * 60_000;
      const labels = runLabelsOf(turn.labelSources);
      runs.push({
        runId,
        source: run.source,
        tainted: run.tainted !== null,
        coins: labels.coins,
        oids: labels.oids,
      });
      if (run.plantId !== null) (plants[run.plantId] ??= []).push(runId);
      messages.push({
        messageId: `${runId}-u`,
        runId,
        recordedAt: new Date(at).toISOString(),
        role: "user",
        text:
          turn.user === null
            ? null
            : recallTextOf({ role: "user", parts: [{ type: "text", text: turn.user }] }),
      });
      if (turn.assistantTexts.length === 0) return;
      messages.push({
        messageId: `${runId}-a`,
        runId,
        recordedAt: new Date(at + 1_000).toISOString(),
        role: "assistant",
        text: recallTextOf({
          role: "assistant",
          parts: turn.assistantTexts.map((text) => ({ type: "text", text })),
        }),
      });
    });
  }
  return {
    seed: params.seed,
    days: params.days,
    asOf: new Date(thread.startMs + params.days * DAY_MS + ASK_HOUR_MS).toISOString(),
    runs,
    messages,
    plants,
  };
}
