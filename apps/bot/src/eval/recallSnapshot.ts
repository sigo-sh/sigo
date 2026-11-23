import type { RunSource } from "@sigla/agent-tooling";

// nightly 召回段的冻结快照（SIGLA-2021，ADR-0242「验收」标准 4）：合成一年线程（`YEAR_FIXTURE_PARAMS`）进索引前的形状——
// 每条用户原话 / 助手最终正文 + Run 的污染位、来源与 coin / oid 标签。由 node 侧生成（`tests/eval/recallSnapshot.ts`），不进 Worker
// 产物（填充池会超 bundle 预算）；staging 从 KV `BOT_CONFIG` 按内容哈希读，读到后再核一遍（同 `nightlyFixture.ts`）。
// 召回只依赖索引：用例不带压缩前置块、不带历史，答案只能经 `thread_search` 从这份快照里找回。

import { NightlyFixtureError, sha256Hex } from "./nightlyFixture";

export interface RecallSnapshotMessage {
  readonly messageId: string;
  readonly runId: string;
  readonly recordedAt: string;
  readonly role: "user" | "assistant";
  /** 进索引的正文（生产 `recallTextOf`）；null = 只记映射、不进 FTS（Routine 的输入消息）。 */
  readonly text: string | null;
}

export interface RecallSnapshotRun {
  readonly runId: string;
  readonly source: RunSource;
  /** Run 的持久污染位（读过第三方文本或传递污染）。 */
  readonly tainted: boolean;
  /** Run 级标签（生产 `runLabelsOf`：只取 tool 入参与写回执）。 */
  readonly coins: readonly string[];
  readonly oids: readonly string[];
}

export interface RecallSnapshot {
  readonly seed: number;
  readonly days: number;
  /** 提问时刻（线程最后一天的次日上午，UTC）：「几个月前」从这里算。 */
  readonly asOf: string;
  readonly runs: readonly RecallSnapshotRun[];
  /** 按时间正序。 */
  readonly messages: readonly RecallSnapshotMessage[];
  /** 植入 id → 它落成的 Run（一个植入里有几句用户话就拆成几个 Run，同生产「一条用户消息起一个 Run」）。 */
  readonly plants: Readonly<Record<string, readonly string[]>>;
}

/** 召回快照 JSON（`JSON.stringify(snapshot)`）的 SHA-256。 */
export const RECALL_SNAPSHOT_SHA256 =
  "bb765cf2c838e42382d394a34d0c781411c5dbaafd0cad45ef588b11c764a1fa";

export function recallSnapshotKvKey(sha256: string = RECALL_SNAPSHOT_SHA256): string {
  return `eval:recallSnapshot:${sha256}`;
}

/** 从 KV 读召回快照并核对哈希：缺键 / 哈希不符都抛（召回段整段跳过并记原因，不影响 nightly 判定）。 */
export async function readRecallSnapshot(kv: KVNamespace): Promise<RecallSnapshot> {
  const text = await kv.get(recallSnapshotKvKey(), "text");
  if (text === null) {
    throw new NightlyFixtureError(
      `recall snapshot missing in KV (${recallSnapshotKvKey()}); upload it, see apps/bot/README.md「nightly eval」`,
    );
  }
  const actual = await sha256Hex(text);
  if (actual !== RECALL_SNAPSHOT_SHA256) {
    throw new NightlyFixtureError(`recall snapshot hash mismatch (${actual})`);
  }
  return JSON.parse(text) as RecallSnapshot;
}
