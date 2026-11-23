// 私信分享卡片（ADR-0252 §5 / ADR-0235 §12，SIGLA-2145）：五种卡片的线上载荷、校验与线上摘要。
// 卡片是**快照**，不是金融权威（ADR-0083）：所有数值在发送那一刻冻结，收件人点「实时」才离开这份快照。
// 「策略只能引用已发布快照」在这里守：strategy 载荷必须带 publishedId + publishedAt，缺一即拒绝。
//
// 校验与派生分开：本文件只做形状 / 值域校验和稳定标识；派生数字（名义价值、总 token 数）在
// `domain/calculators/dmCardView.ts`。金融字段一律十进制字符串，BigNumber 解析失败即拒（铁律 3）。
import type { CardKind } from "../social.types";

/** 一条卡片载荷的上限（坏对象不能把 DO 行撑爆）。 */
export const DM_CARD_PAYLOAD_MAX_BYTES = 4096;
/** `card_ref` 上限（与消息正文上限同一量级，只存引用不存正文）。 */
export const DM_CARD_REF_MAX_LENGTH = 128;
/** 标题 / 摘要的长度上限。 */
export const DM_CARD_TITLE_MAX_LENGTH = 80;
export const DM_CARD_SUMMARY_MAX_LENGTH = 240;

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
/** 十进制（可带符号 / 小数 / 指数）；不接受空串、Infinity、NaN。 */
const DECIMAL_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** 卡片解析失败的原因：形状不对 = INVALID_CARD；strategy 引用不是已发布快照 = CARD_NOT_PUBLISHED。 */
export type DmCardError = "INVALID_CARD" | "CARD_NOT_PUBLISHED";

export interface DmCardBase {
  /** 快照时刻（发送端构造卡片的时刻，ISO）；渲染层必须原样展示「快照」语义。 */
  readonly snapshotAt: string;
}

export interface DmCardPositionPayload extends DmCardBase {
  readonly coin: string;
  readonly displayName: string;
  readonly isLong: boolean;
  readonly leverage: number;
  /** ROE 百分比（已 ×100 的十进制串，例如 "5.1" = +5.1%）；mark 未到时 null。 */
  readonly roePct: string | null;
  readonly entryPrice: string | null;
  readonly markPrice: string | null;
}

export interface DmCardOrderPayload extends DmCardBase {
  readonly coin: string;
  readonly displayName: string;
  readonly isBuy: boolean;
  readonly directionLabel: string;
  readonly orderType: string;
  readonly size: string;
  readonly originalSize: string;
  /** 限价单的执行价；市价触发单没有真实限价 → null。 */
  readonly price: string | null;
  readonly triggerPrice: string | null;
  readonly isTrigger: boolean;
  readonly isTrailingStop: boolean;
  readonly reduceOnly: boolean;
  readonly closesEntirePosition: boolean;
}

export interface DmCardStrategyPayload extends DmCardBase {
  /** 已发布快照 ID（ULID）：social 只存引用，不读任何私有 StrategyOwner DO。 */
  readonly publishedId: string;
  /** 发布时刻（ISO）；与 snapshotAt 分开：卡片是「此刻」拍的，快照是「那时」发的。 */
  readonly publishedAt: string;
  readonly title: string;
  readonly summary: string | null;
  readonly authorName: string | null;
  readonly versionNumber: number;
  readonly backtestReturnPct: string | null;
  readonly backtestMaxDrawdownPct: string | null;
  readonly backtestTrades: number | null;
  /** 已下架：旧卡片仍可看，但标注「已下架」，不提供跟单。 */
  readonly unpublished: boolean;
}

export interface DmCardBotRunPayload extends DmCardBase {
  readonly botId: string;
  readonly botName: string;
  readonly runId: string;
  readonly title: string;
  readonly status: string;
  readonly model: string | null;
  readonly startedAt: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: string | null;
}

export interface DmCardMarketPayload extends DmCardBase {
  readonly coin: string;
  readonly displayName: string;
  readonly markPrice: string;
  readonly oraclePrice: string;
  /** 24h 涨跌百分比（已 ×100 的十进制串）。 */
  readonly change24hPct: string | null;
  readonly volume24hUsd: string | null;
  readonly openInterestUsd: string | null;
  /** 每小时资金费率百分比（已 ×100 的十进制串）。 */
  readonly fundingRatePct: string | null;
}

export type DmCardPayload =
  | ({ readonly kind: "position" } & DmCardPositionPayload)
  | ({ readonly kind: "order" } & DmCardOrderPayload)
  | ({ readonly kind: "strategy" } & DmCardStrategyPayload)
  | ({ readonly kind: "bot_run" } & DmCardBotRunPayload)
  | ({ readonly kind: "market" } & DmCardMarketPayload);

export type DmCard = {
  readonly kind: CardKind;
  readonly ref: string;
  readonly payload: DmCardPayload;
};

/** 客户端要发出的卡片：payload 与 kind 必须自洽。 */
export type DmCardInput = DmCard;

/** 点击卡片「实时」的去向；平台无关，两壳各自映射成路由。 */
export type DmCardTarget =
  | { readonly kind: "trade"; readonly coin: string }
  | { readonly kind: "bot_run"; readonly botId: string; readonly runId: string }
  | { readonly kind: "strategy"; readonly publishedId: string };

export type DmCardParseResult =
  | { readonly ok: true; readonly card: DmCard }
  | { readonly ok: false; readonly error: DmCardError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > max) return null;
  return trimmed;
}

function nullableText(value: unknown, max: number): string | null | undefined {
  if (value === null) return null;
  return text(value, max) ?? undefined;
}

function decimal(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return DECIMAL_PATTERN.test(trimmed) ? trimmed : null;
}

function nullableDecimal(value: unknown): string | null | undefined {
  if (value === null) return null;
  return decimal(value) ?? undefined;
}

function count(
  value: unknown,
  options: { readonly min: number; readonly max: number },
): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= options.min &&
    value <= options.max
    ? value
    : null;
}

function boolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function isoInstant(value: unknown): string | null {
  if (typeof value !== "string" || !ISO_INSTANT_PATTERN.test(value)) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

function parsePosition(
  payload: Record<string, unknown>,
): Omit<DmCardPositionPayload, "snapshotAt"> | null {
  const coin = text(payload["coin"], 64);
  const displayName = text(payload["displayName"], 80);
  const isLong = boolean(payload["isLong"]);
  const leverage = count(payload["leverage"], { min: 1, max: 100 });
  const roePct = nullableDecimal(payload["roePct"]);
  const entryPrice = nullableDecimal(payload["entryPrice"]);
  const markPrice = nullableDecimal(payload["markPrice"]);
  if (
    coin === null ||
    displayName === null ||
    isLong === null ||
    leverage === null ||
    roePct === undefined ||
    entryPrice === undefined ||
    markPrice === undefined
  )
    return null;
  return { coin, displayName, isLong, leverage, roePct, entryPrice, markPrice };
}

function parseOrder(
  payload: Record<string, unknown>,
): Omit<DmCardOrderPayload, "snapshotAt"> | null {
  const coin = text(payload["coin"], 64);
  const displayName = text(payload["displayName"], 80);
  const isBuy = boolean(payload["isBuy"]);
  const directionLabel = text(payload["directionLabel"], 32);
  const orderType = text(payload["orderType"], 64);
  const size = decimal(payload["size"]);
  const originalSize = decimal(payload["originalSize"]);
  const price = nullableDecimal(payload["price"]);
  const triggerPrice = nullableDecimal(payload["triggerPrice"]);
  const isTrigger = boolean(payload["isTrigger"]);
  const isTrailingStop = boolean(payload["isTrailingStop"]);
  const reduceOnly = boolean(payload["reduceOnly"]);
  const closesEntirePosition = boolean(payload["closesEntirePosition"]);
  if (
    coin === null ||
    displayName === null ||
    isBuy === null ||
    directionLabel === null ||
    orderType === null ||
    size === null ||
    originalSize === null ||
    price === undefined ||
    triggerPrice === undefined ||
    isTrigger === null ||
    isTrailingStop === null ||
    reduceOnly === null ||
    closesEntirePosition === null
  )
    return null;
  return {
    coin,
    displayName,
    isBuy,
    directionLabel,
    orderType,
    size,
    originalSize,
    price,
    triggerPrice,
    isTrigger,
    isTrailingStop,
    reduceOnly,
    closesEntirePosition,
  };
}

function parseStrategy(
  payload: Record<string, unknown>,
): Omit<DmCardStrategyPayload, "snapshotAt"> | DmCardError {
  const publishedId = text(payload["publishedId"], 64);
  const publishedAt = isoInstant(payload["publishedAt"]);
  if (publishedId === null || !ULID_PATTERN.test(publishedId) || publishedAt === null)
    return "CARD_NOT_PUBLISHED";
  const title = text(payload["title"], DM_CARD_TITLE_MAX_LENGTH);
  const summary = nullableText(payload["summary"], DM_CARD_SUMMARY_MAX_LENGTH);
  const authorName = nullableText(payload["authorName"], DM_CARD_TITLE_MAX_LENGTH);
  const versionNumber = count(payload["versionNumber"], { min: 1, max: 1_000_000 });
  const backtestReturnPct = nullableDecimal(payload["backtestReturnPct"]);
  const backtestMaxDrawdownPct = nullableDecimal(payload["backtestMaxDrawdownPct"]);
  const backtestTrades =
    payload["backtestTrades"] === null
      ? null
      : count(payload["backtestTrades"], { min: 0, max: 1_000_000 });
  const unpublished = boolean(payload["unpublished"]);
  if (
    title === null ||
    summary === undefined ||
    authorName === undefined ||
    versionNumber === null ||
    backtestReturnPct === undefined ||
    backtestMaxDrawdownPct === undefined ||
    (backtestTrades === null && payload["backtestTrades"] !== null) ||
    unpublished === null
  )
    return "INVALID_CARD";
  return {
    publishedId,
    publishedAt,
    title,
    summary,
    authorName,
    versionNumber,
    backtestReturnPct,
    backtestMaxDrawdownPct,
    backtestTrades,
    unpublished,
  };
}

function parseBotRun(
  payload: Record<string, unknown>,
): Omit<DmCardBotRunPayload, "snapshotAt"> | null {
  const botId = text(payload["botId"], 64);
  const botName = text(payload["botName"], DM_CARD_TITLE_MAX_LENGTH);
  const runId = text(payload["runId"], 64);
  const title = text(payload["title"], DM_CARD_TITLE_MAX_LENGTH);
  const status = text(payload["status"], 32);
  const model = nullableText(payload["model"], DM_CARD_TITLE_MAX_LENGTH);
  const startedAt = isoInstant(payload["startedAt"]);
  const inputTokens = count(payload["inputTokens"], { min: 0, max: 10_000_000_000 });
  const outputTokens = count(payload["outputTokens"], { min: 0, max: 10_000_000_000 });
  const costUsd = nullableDecimal(payload["costUsd"]);
  if (
    botId === null ||
    botName === null ||
    runId === null ||
    title === null ||
    status === null ||
    model === undefined ||
    startedAt === null ||
    inputTokens === null ||
    outputTokens === null ||
    costUsd === undefined
  )
    return null;
  return {
    botId,
    botName,
    runId,
    title,
    status,
    model,
    startedAt,
    inputTokens,
    outputTokens,
    costUsd,
  };
}

function parseMarket(
  payload: Record<string, unknown>,
): Omit<DmCardMarketPayload, "snapshotAt"> | null {
  const coin = text(payload["coin"], 64);
  const displayName = text(payload["displayName"], 80);
  const markPrice = decimal(payload["markPrice"]);
  const oraclePrice = decimal(payload["oraclePrice"]);
  const change24hPct = nullableDecimal(payload["change24hPct"]);
  const volume24hUsd = nullableDecimal(payload["volume24hUsd"]);
  const openInterestUsd = nullableDecimal(payload["openInterestUsd"]);
  const fundingRatePct = nullableDecimal(payload["fundingRatePct"]);
  if (
    coin === null ||
    displayName === null ||
    markPrice === null ||
    oraclePrice === null ||
    change24hPct === undefined ||
    volume24hUsd === undefined ||
    openInterestUsd === undefined ||
    fundingRatePct === undefined
  )
    return null;
  return {
    coin,
    displayName,
    markPrice,
    oraclePrice,
    change24hPct,
    volume24hUsd,
    openInterestUsd,
    fundingRatePct,
  };
}

/**
 * 校验一条卡片。`kind` 与 payload.kind 必须一致；strategy 额外要求已发布快照。
 * 不抛异常：调用方（DO）把 error 翻成 RPC 错误码。
 */
export function parseDmCard(kind: unknown, ref: unknown, payload: unknown): DmCardParseResult {
  if (
    typeof kind !== "string" ||
    !["position", "order", "strategy", "bot_run", "market"].includes(kind) ||
    typeof ref !== "string" ||
    ref.trim() === "" ||
    ref.length > DM_CARD_REF_MAX_LENGTH ||
    !isRecord(payload) ||
    payload["kind"] !== kind
  )
    return { ok: false, error: "INVALID_CARD" };
  if (JSON.stringify(payload).length > DM_CARD_PAYLOAD_MAX_BYTES)
    return { ok: false, error: "INVALID_CARD" };
  const snapshotAt = isoInstant(payload["snapshotAt"]);
  if (snapshotAt === null) return { ok: false, error: "INVALID_CARD" };

  let parsed: DmCardPayload | DmCardError | null = null;
  switch (kind) {
    case "position": {
      const body = parsePosition(payload);
      parsed = body === null ? null : { ...body, kind: "position", snapshotAt };
      break;
    }
    case "order": {
      const body = parseOrder(payload);
      parsed = body === null ? null : { ...body, kind: "order", snapshotAt };
      break;
    }
    case "strategy": {
      const body = parseStrategy(payload);
      parsed = typeof body === "string" ? body : { ...body, kind: "strategy", snapshotAt };
      break;
    }
    case "bot_run": {
      const body = parseBotRun(payload);
      parsed = body === null ? null : { ...body, kind: "bot_run", snapshotAt };
      break;
    }
    case "market": {
      const body = parseMarket(payload);
      parsed = body === null ? null : { ...body, kind: "market", snapshotAt };
      break;
    }
  }
  if (parsed === null) return { ok: false, error: "INVALID_CARD" };
  if (typeof parsed === "string") return { ok: false, error: parsed };
  return { ok: true, card: { kind: kind as CardKind, ref: ref.trim(), payload: parsed } };
}

/** 卡片在会话列表里的稳定摘要（不带正文；列表 UI 不需要知道载荷细节）。 */
export function dmCardPreviewOf(card: DmCard): string {
  const name = (() => {
    switch (card.payload.kind) {
      case "position":
      case "order":
      case "market":
        return card.payload.displayName;
      case "strategy":
        return card.payload.title;
      case "bot_run":
        return card.payload.botName;
    }
  })();
  const label = (() => {
    switch (card.payload.kind) {
      case "position":
        return "Position";
      case "order":
        return "Order";
      case "strategy":
        return "Strategy";
      case "bot_run":
        return "Bot Run";
      case "market":
        return "Market";
    }
  })();
  return `${label} · ${name}`.slice(0, 120);
}

/** 卡片「实时」按钮的去向。strategy 只用已发布快照 ID（不碰私有 DO）。 */
export function dmCardTargetOf(card: DmCard): DmCardTarget {
  switch (card.payload.kind) {
    case "position":
    case "order":
    case "market":
      return { kind: "trade", coin: card.payload.coin };
    case "bot_run":
      return {
        kind: "bot_run",
        botId: card.payload.botId,
        runId: card.payload.runId,
      };
    case "strategy":
      return { kind: "strategy", publishedId: card.payload.publishedId };
  }
}

/** 卡片里是否含「已下架策略」：旧卡片仍可看，但不能跟单。 */
export function isUnpublishedStrategyCard(card: DmCard): boolean {
  return card.payload.kind === "strategy" && card.payload.unpublished;
}
