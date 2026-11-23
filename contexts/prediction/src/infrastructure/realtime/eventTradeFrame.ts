/**
 * eventTradeFrame — 未公开 RTDS `activity/trades` 的严格防腐解码（ADR-0090 / #72）。
 *
 * 该 schema 只由 2026-08-07 spike 观测支持；任何形状漂移都 fail closed，不能拼出半真成交行。
 * envelope timestamp 只做完整性校验，业务时间只认 payload timestamp。
 */
import type { PredictionEventTrade } from "../../domain/entities/PredictionEventTrade";
import { mapEventTrade } from "../data-api/mapEventTrade";

type Json = Record<string, unknown>;

export type EventTradeDecodeResult =
  | { readonly kind: "trade"; readonly trade: PredictionEventTrade }
  | { readonly kind: "ignored" }
  | { readonly kind: "invalid" };

export interface EventTradeFrameScope {
  readonly eventSlug: string;
  readonly allowedConditionIds: readonly string[];
  readonly allowedAssetIds: readonly string[];
}

const CONDITION_PATTERN = /^0x[a-fA-F0-9]{64}$/;
const ASSET_PATTERN = /^\d+$/;
const WALLET_PATTERN = /^0x[a-fA-F0-9]{40}$/;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNonEmptyString(value: unknown): value is string {
  return isString(value) && value.trim() !== "";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function hasCompleteObservedPayload(payload: Json): boolean {
  return (
    isNonEmptyString(payload["asset"]) &&
    ASSET_PATTERN.test(payload["asset"]) &&
    isString(payload["bio"]) &&
    isNonEmptyString(payload["conditionId"]) &&
    CONDITION_PATTERN.test(payload["conditionId"]) &&
    isNonEmptyString(payload["eventSlug"]) &&
    isString(payload["icon"]) &&
    isString(payload["name"]) &&
    isNonEmptyString(payload["outcome"]) &&
    Number.isInteger(payload["outcomeIndex"]) &&
    (payload["outcomeIndex"] as number) >= 0 &&
    isFiniteNumber(payload["price"]) &&
    payload["price"] >= 0 &&
    payload["price"] <= 1 &&
    isString(payload["profileImage"]) &&
    isNonEmptyString(payload["proxyWallet"]) &&
    WALLET_PATTERN.test(payload["proxyWallet"]) &&
    isString(payload["pseudonym"]) &&
    (payload["side"] === "BUY" || payload["side"] === "SELL") &&
    isFiniteNumber(payload["size"]) &&
    payload["size"] > 0 &&
    isNonEmptyString(payload["slug"]) &&
    isFiniteNumber(payload["timestamp"]) &&
    Number.isInteger(payload["timestamp"]) &&
    payload["timestamp"] > 0 &&
    isNonEmptyString(payload["title"]) &&
    isNonEmptyString(payload["transactionHash"]) &&
    (payload["fee"] === undefined || isFiniteNumber(payload["fee"]))
  );
}

export function decodeEventTradeMessage(
  message: unknown,
  scope: EventTradeFrameScope,
): EventTradeDecodeResult {
  if (!isObject(message)) return { kind: "invalid" };
  if (message["topic"] !== "activity" || message["type"] !== "trades") {
    return { kind: "invalid" };
  }
  if (!isFiniteNumber(message["timestamp"]) || !Number.isInteger(message["timestamp"])) {
    return { kind: "invalid" };
  }
  const payload = message["payload"];
  if (!isObject(payload) || !hasCompleteObservedPayload(payload)) return { kind: "invalid" };
  const conditionId = payload["conditionId"] as string;
  const asset = payload["asset"] as string;
  if (
    payload["eventSlug"] !== scope.eventSlug ||
    !scope.allowedConditionIds.includes(conditionId) ||
    !scope.allowedAssetIds.includes(asset)
  ) {
    return { kind: "invalid" };
  }

  const trade = mapEventTrade({
    proxyWallet: payload["proxyWallet"] as string,
    side: payload["side"] as string,
    asset,
    size: payload["size"] as number,
    price: payload["price"] as number,
    timestamp: payload["timestamp"] as number,
    title: payload["title"] as string,
    outcome: payload["outcome"] as string,
    name: payload["name"] as string,
    pseudonym: payload["pseudonym"] as string,
    profileImage: payload["profileImage"] as string,
    transactionHash: payload["transactionHash"] as string,
  });
  return trade === null ? { kind: "invalid" } : { kind: "trade", trade };
}
