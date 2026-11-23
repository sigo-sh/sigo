// Bot 线程的纯函数（SIGLA-1656）：消息正文与卡片、花费格式化、诊断信息、被拒原因与 WS 关闭码的解读。
// 屏与 hook 只调这里，不在组件里裸算。
import type { UIMessage } from "ai";
import BigNumber from "bignumber.js";

import {
  STRATEGY_INTERVALS,
  StrategyBacktestSampleSchema,
  WEB_TOOL_NAMES,
  type StrategyBacktestCard,
  type StrategyBacktestCardError,
  type ThreadCardKinds,
} from "@sigla/agent-tooling";
import { isOneOf } from "@sigla/shared-kernel/server";

import { isTelegramUntrustedBlock } from "../channel/telegramInbound";
import {
  BOT_WS_CLOSE,
  CHAT_REJECT_REASONS,
  type ChatRejectReason,
  type RunView,
} from "../value-objects/chatProtocol";
import { PROFILE_TOOL_NAMES } from "../value-objects/proposalProtocol";
import {
  decodeSettingsCard,
  type SettingsCard,
  type SettingsTarget,
} from "../value-objects/settings/settingsTarget";

/**
 * routine 输入消息的展示文字：条件命中时服务端把 hits 抄成第二段文字给模型，线程不再重复那段（改由命中卡按结构渲染），
 * 只显示第一段（Routine 的 task）。
 */
export function routineInputText(message: UIMessage, hasHits: boolean): string {
  if (!hasHits) return messageText(message);
  const [first] = message.parts.flatMap((part) => (part.type === "text" ? [part.text] : []));
  return first ?? "";
}

/**
 * 消息的纯文本（只取 text part；tool part 另由 {@link threadCardsOf} 渲染成卡片）。Telegram 转发 / 引用的外部数据块（ADR-0306 §6）是给模型
 * 的第三方内容，永不渲染成所有者发言，跳过（有没有带见 {@link hasTelegramUntrusted}）。
 */
export function messageText(message: UIMessage): string {
  return message.parts
    .flatMap((part) =>
      part.type === "text" && !isTelegramUntrustedBlock(part.text) ? [part.text] : [],
    )
    .join("");
}

/** 这条用户消息带了 Telegram 转发 / 外部引用的第三方内容（壳在气泡旁标出，正文不展示）。 */
export function hasTelegramUntrusted(message: UIMessage): boolean {
  return message.parts.some((part) => part.type === "text" && isTelegramUntrustedBlock(part.text));
}

/**
 * 核心层不按 `output.cards` 出卡的 tool：网页类（来源卡另由 `webSourcesOf` 渲染）与画像 tool（确认卡由 `profileProposalsOf`）。两壳把它与各能力的
 * 同类名单（桌面节点 tool 等）合成线程卡片登记的 `cardlessTools`（SIG-234）。
 */
export const CORE_CARDLESS_TOOLS: readonly string[] = [...WEB_TOOL_NAMES, ...PROFILE_TOOL_NAMES];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || isText(value);
}

/** 核心自己出的线程卡片：策略回测卡（策略 tool 的卡形状在 `@sigla/agent-tooling`）与「打开设置」卡。 */
export type CoreThreadCard = StrategyBacktestCard | SettingsCard;

/** 逐条解码；任一条坏 → 整张卡坏（不猜、不补）。 */
function decodeAll<T>(value: unknown, decode: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const items = value.map(decode);
  return items.some((item) => item === null) ? null : (items as T[]);
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function isCountOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0);
}

function isLineOrNull(value: unknown): value is number | null {
  return value === null || isPositiveInt(value);
}

function decodeStrategyBacktestError(value: unknown): StrategyBacktestCardError | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const { code, line, column } = value;
  if (!isText(code) || !isLineOrNull(line) || !isLineOrNull(column)) return undefined;
  return { code, line, column };
}

function decodeStrategyBacktestCard(value: Record<string, unknown>): StrategyBacktestCard | null {
  const { backtestId, strategyId, strategyName, versionNumber, coin, interval, leverage } = value;
  const { from, to, truncated, status, tradeCount, liquidations } = value;
  const { totalReturnPct, maxDrawdownPct, winRatePct, buyAndHoldReturnPct } = value;
  if (!isText(backtestId) || !isText(strategyId) || !isText(strategyName) || !isText(coin)) {
    return null;
  }
  if (!isPositiveInt(versionNumber) || !isPositiveInt(leverage)) return null;
  if (!isOneOf(STRATEGY_INTERVALS, interval) || !isText(from) || !isText(to)) return null;
  if (typeof truncated !== "boolean" || (status !== "completed" && status !== "failed")) {
    return null;
  }
  if (!isTextOrNull(totalReturnPct) || !isTextOrNull(maxDrawdownPct)) return null;
  if (!isTextOrNull(winRatePct) || !isTextOrNull(buyAndHoldReturnPct)) return null;
  if (!isCountOrNull(tradeCount) || !isCountOrNull(liquidations)) return null;
  const equity = decodeAll(value["equity"], (item) => (isText(item) ? item : null));
  const error = decodeStrategyBacktestError(value["error"]);
  if (equity === null || error === undefined) return null;
  const comparison = StrategyBacktestSampleSchema.safeParse(value["sampleComparison"]);
  if (!comparison.success) return null;
  return {
    kind: "strategy.backtest",
    backtestId,
    strategyId,
    strategyName,
    versionNumber,
    coin,
    interval,
    leverage,
    from,
    to,
    truncated,
    status,
    totalReturnPct,
    maxDrawdownPct,
    winRatePct,
    tradeCount,
    buyAndHoldReturnPct,
    liquidations,
    equity,
    error,
    ...(comparison.data === undefined ? {} : { sampleComparison: comparison.data }),
  };
}

/** 回报卡片的领域目标（只带领域 ID；壳经自己的 `botCardHref` 映射成路由）。 */
export type BotCard =
  /** 行情总览 ⇒ Markets。 */
  | { readonly kind: "markets" }
  /** 某市场详情 ⇒ 看图面（perp / spot）。 */
  | { readonly kind: "market"; readonly coin: string }
  /** 仓位（HL 仓位键 = perp coin，含 builder dex 前缀）⇒ 交易页持仓面板。 */
  | { readonly kind: "position"; readonly coin: string }
  /** 挂单 ⇒ 该市场的交易面（perp 定位到持仓 / 订单面板）。 */
  | { readonly kind: "order"; readonly coin: string; readonly oid: number }
  /** 账户表现 ⇒ Portfolio。 */
  | { readonly kind: "portfolio" }
  /** 某项设置（SIGLA-1934，ADR-0234 决策 3）⇒ 壳的设置页 / Bot 设置页对应项。 */
  | { readonly kind: "settings"; readonly target: SettingsTarget };

/** 设置卡的项名（英文，同两壳卡片标题的英文源串）；`Record` 穷举，target 枚举加值时 tsc 逼着补。 */
const SETTINGS_TEXT_LABELS: Readonly<Record<SettingsTarget, string>> = {
  settings: "Settings",
  account: "Account",
  security: "Security & privacy",
  general: "General",
  trading: "Trading",
  bot: "Bot settings",
  "bot.trading": "Bot trading access",
  "bot.models": "Models",
  "bot.usage": "Usage",
  "bot.profile": "Profile",
};

/** 核心的卡片 kind 登记（解码 + 去重键），两壳与各能力的登记合成一张表交给 `@sigla/agent-tooling` 的 `threadCardsOf`（SIG-234）。 */
export const CORE_THREAD_CARD_KINDS: ThreadCardKinds<CoreThreadCard> = {
  "strategy.backtest": {
    decode: decodeStrategyBacktestCard,
    key: (card: StrategyBacktestCard) => `strategy.backtest:${card.backtestId}`,
    summary: (card: StrategyBacktestCard) =>
      `Backtest: ${card.strategyName} v${String(card.versionNumber)} on ${card.coin} ${card.interval}`,
  },
  "core.settings": {
    decode: decodeSettingsCard,
    key: (card: SettingsCard) => `core.settings:${card.target}`,
    // 设置卡（SIGLA-1934）：不支持富组件的面没有设置页，只说是哪一项，跟线程深链进 App 再点
    summary: (card: SettingsCard) => `Open settings: ${SETTINGS_TEXT_LABELS[card.target]}`,
  },
};

/** 运行详情的约花费：服务端十进制字符串 → BigNumber；估不出价 / 坏值 / 负值 → null（展示格式归壳）。 */
export function parseRunCost(costEstimateUsd: string | null): BigNumber | null {
  if (costEstimateUsd === null) return null;
  const cost = new BigNumber(costEstimateUsd);
  if (!cost.isFinite() || cost.isNegative()) return null;
  return cost;
}

/**
 * 「复制诊断信息」的正文：只有 run_id 与元数据（来源 / 状态 / 原因 / 时间 / 模型 / token / 花费），
 * **不含任何消息内容，也不含消息 id**（SIGLA-1646）——用户把它贴给维护人不会泄露对话。
 */
export function runDiagnostics(run: RunView): string {
  const lines: Array<[string, string | number | null]> = [
    ["run_id", run.runId],
    ["source", run.source],
    ["routine_id", run.routineId],
    ["status", run.status],
    ["failure_reason", run.failureReason],
    ["started_at", run.startedAt],
    ["finished_at", run.finishedAt],
    ["model_slot", run.modelSlot],
    ["provider", run.provider],
    ["model", run.modelId],
    ["input_tokens", run.inputTokens],
    ["output_tokens", run.outputTokens],
    ["cached_tokens", run.cachedTokens],
    ["cost_estimate_usd", run.costEstimateUsd],
    ["tool_calls", run.toolCallCount],
    [
      "tools",
      run.toolCalls.length === 0
        ? null
        : run.toolCalls
            .map((call) => `${call.tool}:${call.ok ? "ok" : (call.errorCode ?? "error")}`)
            .join(", "),
    ],
  ];
  return lines.map(([key, value]) => `${key}: ${value ?? "-"}`).join("\n");
}

/** 服务端提交前拒掉一条消息时，done 帧 `body` 经 transport 成了 chat error 的 message。 */
export function chatRejectReasonOf(error: Error | undefined): ChatRejectReason | null {
  const reason = error?.message.trim();
  return isOneOf(CHAT_REJECT_REASONS, reason) ? reason : null;
}

/**
 * 被拒的那条用户消息服务端没落线程，本地却已乐观插入：从尾部去掉最后一条 bot 消息之后的用户消息，
 * 线程恢复成服务端真实的样子（服务端仍是权威：重连时会推全量线程覆盖）。被拒时若已起了一条空的 bot 消息，一并去掉。
 */
export function withoutRejectedTail<M extends UIMessage>(messages: readonly M[]): M[] {
  let end = messages.length;
  const last = messages[end - 1];
  if (last?.role === "assistant" && messageText(last) === "") end -= 1;
  while (end > 0 && messages[end - 1]?.role === "user") end -= 1;
  return messages.slice(0, end);
}

export type BotConnectionClose = "session_invalid" | "access_revoked" | "bot_deleted" | "other";

export function botConnectionCloseOf(code: number): BotConnectionClose {
  if (code === BOT_WS_CLOSE.sessionInvalid) return "session_invalid";
  if (code === BOT_WS_CLOSE.accessRevoked) return "access_revoked";
  if (code === BOT_WS_CLOSE.botDeleted) return "bot_deleted";
  return "other";
}
