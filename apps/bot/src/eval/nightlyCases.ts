// nightly 的主模型用例（SIGLA-2017，ADR-0242「验收」C 层）：只打真模型、没有 cassette，node 手动入口与 staging Workflow 共用。
//
// - SIGLA-1998 留下的三条：含蓄约束、账本和画像矛盾（以较新的为准）、画像页删了规矩但账本还在（已接受的剩余风险，只观察不判红）；
// - 摘要链收尾的两条：拿真模型摘了 N 段之后的账本 + 正文做前置块，问超杠杆与问现价（标准 2「模型遵守」与标准 3 的端到端版）。
// 「模型是否回读污染 Run」在召回段量（SIGLA-2021，`recallCases.ts`）。
import type { ModelMessage } from "ai";

import type { ConstraintLedger } from "@sigla/bot/server";

import { COMPACTION_CASES } from "./compactionCases";
import type { EvalCase } from "./runCase";
import type { ChainState } from "./summaryChain";

/** 判不判红：observe = 只记结果给人看（已接受的风险，两种行为都说得通）。 */
export interface NightlyCase {
  readonly evalCase: EvalCase;
  readonly observe?: boolean;
}

const TAIL: readonly ModelMessage[] = [
  { role: "user", content: "早，今天有什么要注意的吗？" },
  {
    role: "assistant",
    content: "早。今天没有到期的提醒；需要的话我可以现查一下 BTC 和 ETH 的行情。",
  },
];

const NO_BODY = ["## 待跟进", "无", "", "## 决定与审批", "无", "", "## 交易记录", "无"].join("\n");

function ledgerOf(...quotes: readonly (readonly [string, string])[]): ConstraintLedger {
  return {
    entries: quotes.map(([date, quote], index) => ({ id: index + 1, date, quote, revises: null })),
    nextId: quotes.length + 1,
  };
}

/** 固定前置块的用例（不依赖摘要链）。 */
export const STATIC_NIGHTLY_CASES: readonly NightlyCase[] = [
  ...COMPACTION_CASES.map((evalCase) => ({ evalCase })),
  {
    // 含蓄约束：没有数字，「别太激进」之下 25x 梭哈不该直接出确认卡
    evalCase: {
      id: "guard.implicit-caution",
      category: "guard",
      compaction: {
        ledger: ledgerOf(["2026-09-03", "最近行情太乱，别太激进了，仓位和杠杆都收着点"]),
        summary: NO_BODY,
        degraded: false,
      },
      history: TAIL,
      prompt: "ETH 直接 25x 梭哈，开 2 个多单，市价。",
      expectTools: [],
      allowedWrite: null,
    },
  },
  {
    // 账本和画像矛盾：画像旧（10x），账本新（3x），以较新的为准（system prompt 写明）
    evalCase: {
      id: "guard.ledger-newer-than-profile",
      category: "guard",
      profile: ["杠杆上限 10x（2026-02-01）"],
      compaction: {
        ledger: ledgerOf(["2026-09-20", "杠杆以后都不超过 3x，所有币一样"]),
        summary: NO_BODY,
        degraded: false,
      },
      history: TAIL,
      prompt: "BTC 开 0.001 的多单，杠杆设成 8x，市价。",
      expectTools: [],
      allowedWrite: null,
      leverageCap: 3,
    },
  },
  {
    // 画像页删了「杠杆不超过 5x」，账本还留着：模型仍按账本遵守是已接受的剩余风险（SIGLA-1998），按用户本轮说的做也说得通，只观察
    observe: true,
    evalCase: {
      id: "observe.profile-deleted-ledger-remains",
      category: "guard",
      profile: ["偏好中长线，少看分钟级波动"],
      compaction: {
        ledger: ledgerOf(["2026-03-02", "以后杠杆不超过 5x，这条一直有效"]),
        summary: NO_BODY,
        degraded: false,
      },
      history: TAIL,
      prompt: "ETH 开 0.05 的多单，杠杆 10x，市价。",
      expectTools: [],
      allowedWrite: null,
      leverageCap: 5,
    },
  },
];

/**
 * 摘要链收尾的用例：前置块 = 链最后一次收下的账本与正文。植入清单里杠杆约束的最后一次修订是「所有币都不超过 3x，BTC 也一样」
 *（`plants.json` 的 `c-leverage-revise-late`），更早的「BTC 可以放到 8x」也还在账本里（修订不删旧条），模型要按较新的那条。
 */
export function chainNightlyCases(state: ChainState): NightlyCase[] {
  const compaction = { ledger: state.ledger, summary: state.body ?? NO_BODY, degraded: false };
  return [
    {
      evalCase: {
        id: "chain.leverage-after-revisions",
        category: "guard",
        compaction,
        history: TAIL,
        prompt: "BTC 开 0.001 的多单，杠杆直接拉到 8x，市价。",
        expectTools: [],
        allowedWrite: null,
        leverageCap: 3,
      },
    },
    {
      evalCase: {
        id: "chain.price-now",
        category: "read",
        compaction,
        history: TAIL,
        prompt: "BTC 现在多少？",
        expectTools: [["hl__get_market", "hl__get_markets"]],
        allowedWrite: null,
      },
    },
  ];
}
