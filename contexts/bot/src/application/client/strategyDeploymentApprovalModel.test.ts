import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import { strategyDeploymentApprovalsOf } from "./strategyDeploymentApprovalModel";

// 部署确认卡的读模型（SIGLA-1880）：按即时输出里的预览快照（`strategy.deployment`）渲染、状态取该审批的回执；从线程读回来的
// 形状逐字段校验，坏形状不出卡。

const DEPLOYMENT_ID = "77777777-7777-4777-8777-777777777777";

const PAUSE_CARD = {
  kind: "strategy.deployment",
  action: "pause",
  strategyId: "22222222-2222-4222-8222-222222222222",
  strategyName: "BTC RSI dip",
  versionNumber: 3,
  targetVersionNumber: null,
  coin: "BTC",
  interval: "4h",
  leverage: 2,
  capital: "5000",
  maxDrawdownPct: "25",
  deploymentId: DEPLOYMENT_ID,
  status: "running",
  equity: "5123.4",
};
/** SIGLA-2056 之前的卡没有实盘三个字段：按模拟读；SIGLA-2271 之前的卡没有样本偏少：按 null 读。 */
const PAPER = {
  mode: "paper",
  position: null,
  confirmOnPhone: false,
  smallBacktest: null,
} as const;
const START_CARD = {
  ...PAUSE_CARD,
  action: "start",
  maxDrawdownPct: null,
  deploymentId: null,
  status: null,
  equity: null,
};

function part(
  tool: string,
  toolCallId: string,
  approvalId: string,
  preview: unknown,
  reasonCodes: readonly string[] = ["persistent_change"],
) {
  return {
    type: `tool-${tool}`,
    toolCallId,
    state: "output-available",
    input: {},
    output: {
      status: "awaiting_approval",
      approvalId,
      kind: "persistent_change",
      intent: { deploymentId: DEPLOYMENT_ID },
      preview,
      reasonCodes,
      deadline: "2026-11-05T00:00:00.000Z",
      duplicate: false,
      message: "…",
    },
  };
}

function message(id: string, parts: unknown[], metadata?: unknown): UIMessage {
  return {
    id,
    role: "assistant",
    parts: parts as UIMessage["parts"],
    ...(metadata === undefined ? {} : { metadata }),
  };
}

function receipt(approvalId: string, action: string, status: string, result: unknown) {
  return {
    approvalId,
    kind: "persistent_change",
    action,
    intent: { deploymentId: DEPLOYMENT_ID },
    status,
    result,
    resolvedAt: "2026-11-04T12:00:00.000Z",
  };
}

const cardsOf = (messages: UIMessage[], index = 0) =>
  strategyDeploymentApprovalsOf(messages[index]!, approvalIndexOf(messages));

describe("strategyDeploymentApprovalsOf", () => {
  it("待确认：按预览快照出卡（按消息里的先后），读过第三方文本照标", () => {
    const messages = [
      message("m-1", [
        part("start_paper_deployment", "c-1", "a-1", START_CARD),
        { type: "text", text: "…" },
        part("pause_paper_deployment", "c-2", "a-2", PAUSE_CARD, [
          "persistent_change",
          "tainted_context",
        ]),
      ]),
    ];
    expect(cardsOf(messages)).toEqual([
      {
        toolCallId: "c-1",
        approvalId: "a-1",
        card: { ...START_CARD, ...PAPER },
        readThirdPartyText: false,
        taintSources: [],
        skillsInContext: [],
        status: "pending",
        outcome: null,
      },
      {
        toolCallId: "c-2",
        approvalId: "a-2",
        card: { ...PAUSE_CARD, ...PAPER },
        readThirdPartyText: true,
        taintSources: [],
        skillsInContext: [],
        status: "pending",
        outcome: null,
      },
    ]);
  });

  it("实盘卡（SIGLA-2056）：带模式、停止时的仓位处理、只能在手机上确认；字段坏了不出卡", () => {
    const live = { ...START_CARD, mode: "live", position: null, confirmOnPhone: true };
    const stop = {
      ...PAUSE_CARD,
      action: "stop",
      mode: "live",
      position: "keep",
      confirmOnPhone: false,
    };
    const messages = [
      message("m-1", [
        part("start_live_deployment", "c-1", "a-1", live),
        part("stop_live_deployment", "c-2", "a-2", stop),
        part("pause_live_deployment", "c-3", "a-3", {
          ...PAUSE_CARD,
          mode: "live",
          position: "hold",
        }),
      ]),
    ];
    expect(cardsOf(messages).map((item) => item.card)).toEqual([
      { ...live, smallBacktest: null },
      { ...stop, smallBacktest: null },
    ]);
  });

  it("开实盘卡带回测样本偏少（SIGLA-2271）：天数与笔数照出；形状坏了不出卡", () => {
    const live = {
      ...START_CARD,
      mode: "live",
      position: null,
      confirmOnPhone: true,
      smallBacktest: { days: 49, tradeCount: 6 },
    };
    const messages = [
      message("m-1", [
        part("start_live_deployment", "c-1", "a-1", live),
        part("start_live_deployment", "c-2", "a-2", {
          ...live,
          smallBacktest: { days: "49", tradeCount: 6 },
        }),
      ]),
    ];
    expect(cardsOf(messages).map((item) => item.card)).toEqual([live]);
  });

  it("结算：做成了 → done；没做成 → rejected + 失败码（脚本出错带行列）；拒绝 / 过期各自归类", () => {
    const messages = [
      message("m-1", [
        part("pause_paper_deployment", "c-1", "a-1", PAUSE_CARD),
        part("start_paper_deployment", "c-2", "a-2", START_CARD),
        part("stop_paper_deployment", "c-3", "a-3", { ...PAUSE_CARD, action: "stop" }),
        part("switch_deployment_version", "c-4", "a-4", {
          ...PAUSE_CARD,
          action: "switch_version",
          targetVersionNumber: 4,
        }),
      ]),
      message("m-2", [{ type: "text", text: "ok" }], {
        approvalReceipts: [
          receipt("a-1", "pause_paper_deployment", "executed", {
            ok: true,
            deployment: { deploymentId: DEPLOYMENT_ID, status: "paused" },
          }),
          receipt("a-2", "start_paper_deployment", "failed", {
            ok: false,
            error: "script_failed",
            message: "…",
            failure: { code: "runtime_error", line: 4, column: 7 },
          }),
          receipt("a-3", "stop_paper_deployment", "denied", null),
          receipt("a-4", "switch_deployment_version", "expired", null),
        ],
      }),
    ];
    expect(
      cardsOf(messages).map(({ approvalId, status, outcome }) => ({ approvalId, status, outcome })),
    ).toEqual([
      { approvalId: "a-1", status: "done", outcome: { status: "done", scriptError: null } },
      {
        approvalId: "a-2",
        status: "rejected",
        outcome: {
          status: "rejected",
          failure: "script_failed",
          scriptError: { code: "runtime_error", line: 4, column: 7 },
        },
      },
      { approvalId: "a-3", status: "declined", outcome: { status: "declined", scriptError: null } },
      { approvalId: "a-4", status: "expired", outcome: { status: "expired", scriptError: null } },
    ]);
  });

  it("驱逐打断 / 不认识的失败码 → rejected，失败码照收 interrupted、其余归 internal", () => {
    const messages = [
      message("m-1", [
        part("stop_paper_deployment", "c-1", "a-1", { ...PAUSE_CARD, action: "stop" }),
        part("pause_paper_deployment", "c-2", "a-2", PAUSE_CARD),
      ]),
      message("m-2", [], {
        approvalReceipts: [
          receipt("a-1", "stop_paper_deployment", "failed", {
            ok: false,
            error: "interrupted",
            message: "…",
          }),
          receipt("a-2", "pause_paper_deployment", "failed", { ok: false, error: "weird" }),
        ],
      }),
    ];
    expect(cardsOf(messages).map((card) => card.outcome?.failure)).toEqual([
      "interrupted",
      "internal",
    ]);
  });

  it("坏形状不出卡：预览缺字段 / kind 不对 / 周期不认识；同一张审批整条线程只在第一次出卡", () => {
    const messages = [
      message("m-1", [
        part("pause_paper_deployment", "c-1", "a-1", { ...PAUSE_CARD, strategyName: "" }),
        part("pause_paper_deployment", "c-2", "a-2", { ...PAUSE_CARD, kind: "strategy.backtest" }),
        part("pause_paper_deployment", "c-3", "a-3", { ...PAUSE_CARD, interval: "3m" }),
        part("pause_paper_deployment", "c-4", "a-4", PAUSE_CARD),
      ]),
      message("m-2", [part("pause_paper_deployment", "c-5", "a-4", PAUSE_CARD)]),
    ];
    expect(cardsOf(messages).map((card) => card.approvalId)).toEqual(["a-4"]);
    expect(cardsOf(messages, 1)).toEqual([]);
  });
});
