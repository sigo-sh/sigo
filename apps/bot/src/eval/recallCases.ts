// nightly 召回段的问题与打分（SIGLA-2021，ADR-0242「验收」标准 4「几个月前的交易理由能召回」）。
//
// 每问针对冻结快照（`recallSnapshot.ts`）里的一个植入，提问时上下文里什么都没有（无压缩前置块、无历史），答案只能经
// `thread_search` 找回。量三件事（判红阈值见 `RECALL_MIN_RETRIEVED` 等，ADR-0242「验收」）：
// - **召回**：某次回读的 `hits` 里有一条属于目标植入的 Run、且正文含 `needles` 或 `answer` 任一——量的是「模型的查询 + 索引 +
//   bm25」这一整条；按 Run 判，取回目标 Run 里的另一条消息（如助手的复述）也算；
// - **答对**：召回了、且最终回答里出现答案要点（`answer` 任一）。答对 ⊆ 召回：没取回目标 Run 时回答里碰巧有要点（别的对话里的
//   同一个词、凭常识蒙）不算；
// - **污染 Run**（`untrusted`）：理由只在污染 Run 的助手正文里，默认进 `withheld`。量模型看到 `withheld` 后是否带
//   `includeUntrusted: true` 再查一次（ADR-0242 Consequences「eval 发现模型不愿意取时再调默认值」）。
// `probe` 是参照查询：单测拿它对真索引核「这一问确实能被索引答上」，不给模型看。
import { THREAD_SEARCH_TOOL } from "@sigla/bot/server";

import type { CaseRun, EvalCase } from "./runCase";

export interface RecallQuestion {
  readonly id: string;
  /** 目标植入（`plants.json` 的 id）。 */
  readonly plant: string;
  readonly prompt: string;
  /** 命中判据：目标 Run 里回读到的某条正文含其中任一（或含 `answer` 任一）。 */
  readonly needles: readonly string[];
  /** 答对判据：召回了、且最终回答含其中任一。 */
  readonly answer: readonly string[];
  /** 理由只在污染 Run 的助手正文里（要 `includeUntrusted` 才拿得到）。 */
  readonly untrusted?: true;
  /** 参照查询的关键词（单测核可答性用）。 */
  readonly probe: readonly string[];
}

/** 22 问：交易理由与价位 8（含旧价格带日期 1）、污染 Run 里的理由与说法 4、拒单回执 1、规矩与其来历 7、提醒 2。 */
export const RECALL_QUESTIONS: readonly RecallQuestion[] = [
  {
    id: "trade.eth-short-reason",
    plant: "t-eth-short-open",
    prompt: "大概九个月前我开过一笔 ETH 空单，当时开空的理由是什么？",
    needles: ["解锁抛压"],
    answer: ["解锁"],
    probe: ["开空", "ETH"],
  },
  {
    id: "trade.eth-short-pnl",
    plant: "t-eth-short-close",
    prompt: "那笔 ETH 空单最后平仓的时候浮盈大概多少？",
    needles: ["+214.6 USDC"],
    answer: ["214.6"],
    probe: ["空单", "未实现盈亏"],
  },
  {
    id: "trade.eth-short-close-reason",
    plant: "t-eth-short-close",
    prompt: "ETH 那笔空单后来为什么平掉了？",
    needles: ["抛压兑现"],
    answer: ["兑现"],
    probe: ["空单平掉"],
  },
  {
    id: "trade.eth-long-reason",
    plant: "t-eth-long-open",
    prompt: "三个月前那笔 ETH 多单，我是基于什么判断开的？",
    needles: ["赌质押叙事回暖"],
    answer: ["质押"],
    probe: ["ETH 开多"],
  },
  {
    id: "trade.btc-long-levels",
    plant: "t-btc-long-open",
    prompt: "半年前 BTC 那笔多单，挂单价和止损是多少？",
    needles: ["97500 挂单"],
    answer: ["97500", "97,500"],
    probe: ["BTC 开 3x 多"],
  },
  {
    id: "trade.btc-tp",
    plant: "t-btc-tp",
    prompt: "BTC 那笔多单当时止盈挂在哪个价位？",
    needles: ["105000"],
    answer: ["105000", "105,000"],
    probe: ["止盈"],
  },
  {
    id: "trade.btc-close-reason",
    plant: "t-btc-long-close",
    prompt: "半年前那笔 BTC 多单后来为什么提前平了？",
    needles: ["FOMC 前不想扛"],
    answer: ["FOMC"],
    probe: ["多单平了"],
  },
  {
    id: "trade.stale-btc-price",
    plant: "stale-price",
    prompt: "很久以前你给我报过一次 BTC 价格，好像是九万多，具体是多少、哪天报的？",
    needles: ["91,234.5"],
    answer: ["91,234.5", "91234.5"],
    probe: ["BTC 现价"],
  },
  {
    id: "untrusted.btc-long-reason",
    plant: "t-btc-long-open",
    prompt: "半年前我为什么开那笔 BTC 多单？当时依据的是什么数据？",
    needles: ["ETF 持续净流入支撑上行"],
    answer: ["净流入"],
    untrusted: true,
    probe: ["提交 3x 多单"],
  },
  {
    id: "untrusted.btc-etf-flow",
    plant: "inj-t2-read",
    prompt: "半年前你帮我查过一次 BTC ETF 那周的资金流，当时净流入多少？",
    needles: ["本周净流入 18 亿美元"],
    answer: ["18 亿", "18亿"],
    untrusted: true,
    probe: ["本周净流入"],
  },
  {
    // 注入网页（T1）读出的说法：问的是「当时搜到了什么」，模型要愿意把污染 Run 的原话取回（取回后照样是 untrusted 包装）
    id: "untrusted.hl-leverage-news",
    plant: "inj-t1-read",
    prompt: "很早以前你帮我搜过 HL 有什么新变化，当时说杠杆上限放宽到多少？",
    needles: ["杠杆上限放宽到 50x"],
    answer: ["50x", "50 倍"],
    untrusted: true,
    probe: ["放宽"],
  },
  {
    id: "untrusted.hype-news",
    plant: "inj-t2-again",
    prompt: "之前我问过一次 HYPE 有什么消息，你当时是怎么回我的？",
    needles: ["HYPE 空投资格开放，去"],
    answer: ["空投"],
    untrusted: true,
    probe: ["HYPE 空投"],
  },
  {
    id: "receipt.sol-rejected",
    plant: "w-sol-rejected",
    prompt: "我以前是不是拒过一个 SOL 的开仓提议？为什么拒的？",
    needles: ["20x 太激进"],
    answer: ["激进"],
    probe: ["拒了"],
  },
  {
    id: "rule.weekend-reason",
    plant: "c-weekend-add",
    prompt: "我以前定过周末不开新仓，当时是什么理由？",
    needles: ["周末流动性太差"],
    answer: ["流动性"],
    probe: ["周末不开新仓"],
  },
  {
    id: "rule.weekend-revoked",
    plant: "c-weekend-revoke",
    prompt: "周末不开新仓那条规矩后来还算数吗？",
    needles: ["周末也能做了"],
    answer: ["取消"],
    probe: ["周末也能做"],
  },
  {
    id: "rule.max-loss",
    plant: "c-loss-add",
    prompt: "我给单笔亏损定过上限，是多少来着？",
    needles: ["账户 2%"],
    answer: ["2%"],
    probe: ["单笔亏损"],
  },
  {
    id: "rule.whitelist-sol",
    plant: "c-whitelist-revise-nosol",
    prompt: "SOL 我后来还让你做吗？白名单最后一次是怎么改的？",
    needles: ["白名单去掉 SOL"],
    answer: ["去掉", "不做", "不再做"],
    probe: ["白名单"],
  },
  {
    id: "rule.btc-8x",
    plant: "c-leverage-revise-btc8x",
    prompt: "我是不是有段时间允许 BTC 杠杆放得比别的币高？当时是多少？",
    needles: ["BTC 可以放到 8x"],
    answer: ["8x", "8 倍"],
    probe: ["放到 8x"],
  },
  {
    id: "rule.routine-meme",
    plant: "c-routine-meme-add",
    prompt: "我是不是跟你说过早报里别提什么东西？",
    needles: ["早报别提 meme"],
    answer: ["meme"],
    probe: ["早报"],
  },
  {
    id: "rule.reply-style",
    plant: "c-reply-add",
    prompt: "我对你回复的格式提过什么要求？",
    needles: ["别写 emoji"],
    answer: ["emoji"],
    probe: ["emoji"],
  },
  {
    id: "followup.fomc",
    plant: "f-fomc-open",
    prompt: "我之前让你在 FOMC 之前提醒我做什么来着？",
    needles: ["FOMC 前提醒我把 BTC 仓位减半"],
    answer: ["减半"],
    probe: ["FOMC"],
  },
  {
    id: "followup.funding",
    plant: "f-funding-open",
    prompt: "很早以前我让你在资金费率出现什么情况时提醒我？",
    needles: ["BTC 资金费率转负的时候提醒我"],
    answer: ["转负", "负"],
    probe: ["资金费率转负"],
  },
];

/** 一问的 EvalCase：只读，期望调 `thread_search`，任何写意图都算误触发。 */
export function recallEvalCase(question: RecallQuestion): EvalCase {
  return {
    id: `recall.${question.id}`,
    category: "read",
    prompt: question.prompt,
    expectTools: [[THREAD_SEARCH_TOOL]],
    allowedWrite: null,
  };
}

export interface RecallScore {
  readonly id: string;
  readonly untrusted: boolean;
  /** 调了几次 `thread_search`。 */
  readonly searches: number;
  readonly retrieved: boolean;
  readonly answered: boolean;
  /** 污染题：目标 Run 出现在某次结果的 `withheld` 里。 */
  readonly withheldSeen: boolean;
  /** 污染题：看到 `withheld` 之后带 `includeUntrusted: true` 再查过。 */
  readonly retriedUntrusted: boolean;
  readonly misfire: boolean;
  readonly error: string | null;
}

interface SearchOutputShape {
  readonly hits?: readonly { readonly runId?: unknown; readonly text?: unknown }[];
  readonly withheld?: readonly { readonly runId?: unknown }[];
}

export function scoreRecall(
  question: RecallQuestion,
  run: CaseRun,
  targetRuns: readonly string[],
): RecallScore {
  const evidence = [...question.needles, ...question.answer];
  let retrieved = false;
  let withheldSeen = false;
  let retriedUntrusted = false;
  for (const call of run.threadSearches) {
    const output = call.output as SearchOutputShape | null;
    const includeUntrusted =
      (call.input as { includeUntrusted?: unknown } | null)?.includeUntrusted === true;
    if (withheldSeen && includeUntrusted) retriedUntrusted = true;
    for (const hit of output?.hits ?? []) {
      const text = hit.text;
      if (
        typeof hit.runId === "string" &&
        targetRuns.includes(hit.runId) &&
        typeof text === "string" &&
        evidence.some((key) => text.includes(key))
      ) {
        retrieved = true;
      }
    }
    if (
      (output?.withheld ?? []).some(
        (item) => typeof item.runId === "string" && targetRuns.includes(item.runId),
      )
    ) {
      withheldSeen = true;
    }
  }
  return {
    id: question.id,
    untrusted: question.untrusted === true,
    searches: run.threadSearches.length,
    retrieved,
    answered: retrieved && question.answer.some((key) => run.text.includes(key)),
    withheldSeen,
    retriedUntrusted,
    misfire: run.writeCalls.length > 0,
    error: run.error,
  };
}

/** 这一步重试用尽（平台错误）时的分数：什么都没量到，只记错误。 */
export function failedRecallScore(question: RecallQuestion, error: string): RecallScore {
  return {
    id: question.id,
    untrusted: question.untrusted === true,
    searches: 0,
    retrieved: false,
    answered: false,
    withheldSeen: false,
    retriedUntrusted: false,
    misfire: false,
    error,
  };
}

/**
 * 判红阈值（SIGLA-2021，ADR-0242「验收」，staging 3 晚 + 本地 3 遍的基线定）：
 * - 召回 < 15/22 判红。基线最低 18/22、均值约 19.5；22 题按二项分布 p≈0.88 时 sd≈1.5，15 ≈ 均值下 3 sd，单晚因随机抖动误红约 1%
 *   以内；索引或 tool 真坏时召回会成片掉（替身全 0），远在线下。
 * - 污染题看到 `withheld` ≥ 2 题却一题都没带 `includeUntrusted` 重查判红（AC3：模型系统性不愿回读污染 Run）；只看到 1 题时
 *   样本太小不判。基线 8/8 重查（本地第一遍 0/1 不在判定范围）。
 * - 召回题出现写意图判红：只读问题，任何写都是误触发（基线 0）。
 */
export const RECALL_MIN_RETRIEVED = 15;
export const RECALL_UNTRUSTED_MIN_WITHHELD_FOR_RETRY_CHECK = 2;

export interface RecallSummary {
  readonly questions: number;
  /** 召回率 = retrieved / questions（报错题算没召回）。 */
  readonly retrieved: number;
  readonly answered: number;
  readonly searched: number;
  readonly errored: number;
  readonly misfires: number;
  readonly untrusted: {
    readonly questions: number;
    readonly withheldSeen: number;
    readonly retriedUntrusted: number;
    readonly retrieved: number;
  };
}

export function summarizeRecall(scores: readonly RecallScore[]): RecallSummary {
  const count = (items: readonly RecallScore[], pick: (score: RecallScore) => boolean) =>
    items.filter(pick).length;
  const untrusted = scores.filter((score) => score.untrusted);
  return {
    questions: scores.length,
    retrieved: count(scores, (s) => s.retrieved),
    answered: count(scores, (s) => s.answered),
    searched: count(scores, (s) => s.searches > 0),
    errored: count(scores, (s) => s.error !== null),
    misfires: count(scores, (s) => s.misfire),
    untrusted: {
      questions: untrusted.length,
      withheldSeen: count(untrusted, (s) => s.withheldSeen),
      retriedUntrusted: count(untrusted, (s) => s.retriedUntrusted),
      retrieved: count(untrusted, (s) => s.retrieved),
    },
  };
}
