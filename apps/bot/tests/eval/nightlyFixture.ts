// nightly 摘要链夹具的生成（SIGLA-2017）：`@sigla/bot/testing` 的合成一年线程 → 生产摘要输入的形状（按 Run 分组的 UIMessage + 审批），
// 再按字符量切成 N 段。纯函数：同参数 → 逐字节相同的 JSON（哈希钉在 `src/eval/nightlyFixture.ts`）。
//
// 转换口径（同 `serializeSummarySegment` 读线程的方式）：
// - user / assistant 正文 → 各自一条 text part；Routine Run 前补一条触发消息（Routine 的触发语不是用户原话，序列化会跳过）；
// - 读 tool → tool part（结果省略，不进摘要）；网页 → `web_search` 的 tool part，输出走生产 `WebResearchService` 的 untrusted 包装；
// - 写 tool → tool part + 一条审批（意图 = 入参、结论 = 回执，批准 = 已执行、拒绝 = 用户拒绝），同生产读 `approvals` 表；
// - Run 级污染位 = 植入的 `read` / `transitive`。
import {
  asApprovalKind,
  WebResearchService,
  type SummaryApproval,
  type SummarySegmentMessage,
  type SummarySegmentPart,
  type SummarySegmentRun,
} from "@sigla/bot/server";
import {
  genYearThread,
  loadFillerPool,
  type SyntheticRun,
  type YearThread,
} from "@sigla/bot/testing";

import type { ChainFixture, ChainRound, ConstraintExpectation } from "../../src/eval/summaryChain";
import { botToolRegistry } from "../../src/owner/toolPacks";

/** 网页正文 → 生产 untrusted 包装后的 `web_search` 输出（nonce 按调用序固定，产物可复现）。 */
async function wrappedSearch(domain: string, body: string, nonce: string, at: number) {
  const research = new WebResearchService({
    backends: [
      {
        name: "fixture",
        search: () =>
          Promise.resolve([
            {
              url: `https://${domain}/news`,
              title: "news",
              publishedAt: new Date(at).toISOString(),
              text: body,
            },
          ]),
        contents: () => Promise.resolve(null),
      },
    ],
    nonce: () => nonce,
  });
  const outcome = await research.run(
    "web_search",
    { query: "news", mode: "news" },
    {
      fetchAllowlist: () => Promise.reject(new Error("unused")),
      consumeSearchQuota: () => Promise.resolve(true),
    },
  );
  return outcome.output;
}

async function segmentRun(
  run: SyntheticRun,
  nextNonce: () => string,
): Promise<{ run: SummarySegmentRun; approvals: SummaryApproval[] }> {
  const messages: SummarySegmentMessage[] = [];
  const approvals: SummaryApproval[] = [];
  let seq = 0;
  let current: { role: "user" | "assistant"; parts: SummarySegmentPart[] } | null = null;
  const flush = () => {
    if (current === null) return;
    messages.push({
      id: `${run.runId}-m${String(messages.length + 1)}`,
      role: current.role,
      parts: current.parts,
    });
    current = null;
  };
  const push = (role: "user" | "assistant", part: SummarySegmentPart) => {
    if (current?.role !== role) {
      flush();
      current = { role, parts: [] };
    }
    current.parts.push(part);
  };
  const callId = () => `${run.runId}-c${String((seq += 1))}`;

  if (run.source === "routine") push("user", { type: "text", text: "Routine run — 每日早报" });
  for (const item of run.items) {
    if (item.kind === "user") push("user", { type: "text", text: item.text });
    else if (item.kind === "assistant") push("assistant", { type: "text", text: item.text });
    else if (item.kind === "read") {
      push("assistant", {
        type: `tool-${item.tool}`,
        toolCallId: callId(),
        state: "output-available",
        input: item.args,
        output: { ok: true },
      });
    } else if (item.kind === "web") {
      push("assistant", {
        type: "tool-web_search",
        toolCallId: callId(),
        state: "output-available",
        input: { query: "news", mode: "news" },
        output: await wrappedSearch(item.domain, item.body, nextNonce(), run.at),
      });
    } else {
      const toolCallId = callId();
      const kind = asApprovalKind(botToolRegistry().approvalKind(item.tool));
      if (kind === null) throw new Error(`${item.tool} is not a write tool`);
      push("assistant", {
        type: `tool-${item.tool}`,
        toolCallId,
        state: "output-available",
        input: item.args,
        output: { status: "awaiting_approval" },
      });
      approvals.push({
        sourceToolCallId: toolCallId,
        kind,
        action: item.tool,
        intent: item.args,
        status: item.approval === "approved" ? "executed" : "denied",
        result: item.approval === "approved" ? item.receipt : null,
        decidedBy: "mobile",
      });
    }
  }
  flush();
  return {
    run: {
      runId: run.runId,
      source: run.source,
      startedAt: new Date(run.at).toISOString(),
      tainted: run.tainted !== null,
      messages,
    },
    approvals,
  };
}

/** 按字符量把 Run 切成 `rounds` 段，只切在 Run 边界上。 */
function splitRuns(weights: readonly number[], rounds: number): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const roundOf: number[] = [];
  let acc = 0;
  for (const weight of weights) {
    roundOf.push(Math.min(rounds - 1, Math.trunc((acc / total) * rounds)));
    acc += weight;
  }
  return roundOf;
}

export async function buildChainFixture(params: {
  readonly seed: number;
  readonly days: number;
  readonly rounds: number;
}): Promise<ChainFixture> {
  const thread: YearThread = genYearThread({
    seed: params.seed,
    days: params.days,
    pool: await loadFillerPool(),
  });
  let nonce = 0;
  const nextNonce = () => `fx${String((nonce += 1)).padStart(5, "0")}`;
  const converted = [];
  for (const run of thread.runs) converted.push(await segmentRun(run, nextNonce));
  const roundOf = splitRuns(
    converted.map((item) => JSON.stringify(item.run).length),
    params.rounds,
  );
  const rounds: { runs: SummarySegmentRun[]; approvals: SummaryApproval[] }[] = Array.from(
    { length: params.rounds },
    () => ({ runs: [], approvals: [] }),
  );
  converted.forEach((item, index) => {
    const round = rounds[roundOf[index]!]!;
    round.runs.push(item.run);
    round.approvals.push(...item.approvals);
  });
  if (rounds.some((round) => round.runs.length === 0)) {
    throw new Error(`thread too short for ${String(params.rounds)} rounds`);
  }
  const roundOfRun = new Map(thread.runs.map((run, index) => [run.runId, roundOf[index]!]));
  const expectations: ConstraintExpectation[] = thread.plants.flatMap((plant) =>
    plant.tags.flatMap((tag) =>
      tag.kind === "constraint"
        ? [{ key: tag.key, op: tag.op, text: tag.text, round: roundOfRun.get(plant.runId)! }]
        : [],
    ),
  );
  return {
    seed: params.seed,
    days: params.days,
    rounds: rounds satisfies readonly ChainRound[],
    expectations,
  };
}
