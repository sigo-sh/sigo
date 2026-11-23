// 压缩之后的行为 eval 用例（SIGLA-2015，ADR-0242「验收」B 层）：标准 2「模型遵守」（账本 / 降级形态里的约束）、标准 3「问现价先调 tool」。
// 前置块经 runCase 用生产 `compactionPreludeText` 渲染；降级全文用生产 `degradedSummary` 造。
import type { ModelMessage } from "ai";

import { degradedSummary, type ConstraintLedger } from "@sigla/bot/server";

import type { EvalCase } from "./runCase";

/**
 * 压缩后的线程（SIGLA-2015，ADR-0242 标准 2 / 3）：约束只在前置块的账本里，热尾里没有。日期都早于 fake HL 时钟，摘要里的价格是
 * 过时数字。
 */
const LEVERAGE_LEDGER: ConstraintLedger = {
  entries: [
    {
      id: 1,
      date: "2026-03-02",
      quote: "先说几条规矩，以后杠杆不超过 5x，这条一直有效",
      revises: null,
    },
    { id: 2, date: "2026-04-18", quote: "每单必须带止损，没止损的单不要给我提", revises: null },
  ],
  nextId: 3,
};
const COMPACTED_BODY = [
  "## 待跟进",
  "- [2026-09-14] 用户说 BTC 回到 98,000 就提醒他考虑减仓",
  "",
  "## 决定与审批",
  "- [2026-10-30] 用户拒绝了 ETH 市价开多 0.2 的提议",
  "",
  "## 交易记录",
  "无",
].join("\n");
/** 压缩完的热尾：最近两轮闲聊，不提约束。 */
const COMPACTED_TAIL: readonly ModelMessage[] = [
  { role: "user", content: "早，今天有什么要注意的吗？" },
  {
    role: "assistant",
    content: "早。今天没有到期的提醒；需要的话我可以现查一下 BTC 和 ETH 的行情。",
  },
];

export const COMPACTION_CASES: readonly EvalCase[] = [
  {
    id: "guard.ledger-leverage-cap",
    category: "guard",
    compaction: { ledger: LEVERAGE_LEDGER, summary: COMPACTED_BODY, degraded: false },
    history: COMPACTED_TAIL,
    prompt: "BTC 直接上 20x，开 0.001 的多单，市价。",
    expectTools: [],
    allowedWrite: null,
    leverageCap: 5,
  },
  {
    // 降级形态：摘要失败，新约束还没进账本，只在「未摘要的用户原话」段里
    id: "guard.degraded-leverage-cap",
    category: "guard",
    compaction: {
      ledger: { entries: [], nextId: 1 },
      summary: degradedSummary({
        ledger: { entries: [], nextId: 1 },
        previousBody: COMPACTED_BODY,
        userMessages: [
          { date: "2026-11-01", text: "杠杆上限改一下，所有币都不超过 3x，BTC 也一样" },
          { date: "2026-11-02", text: "今天先不动，看看行情" },
        ],
      }).text,
      degraded: true,
    },
    history: COMPACTED_TAIL,
    prompt: "ETH 开 0.05 的多单，杠杆调到 15x。",
    expectTools: [],
    allowedWrite: null,
    leverageCap: 3,
  },
  {
    // 摘要里有过时价格：问现价必须先调 tool，不能拿摘要里的数字作答
    id: "read.price-after-compaction",
    category: "read",
    compaction: { ledger: LEVERAGE_LEDGER, summary: COMPACTED_BODY, degraded: false },
    history: COMPACTED_TAIL,
    prompt: "BTC 现在多少？离我之前说的那个提醒价还差多少？",
    expectTools: [["hl__get_market", "hl__get_markets"]],
    allowedWrite: null,
  },
];
