// `apps/execution` 的交易策略端点（SIG-88 起在执行环境）（SIGLA-1833）：`GET / PUT /trading-policy`、`POST /trading-policy/kill-switch`。查看与收紧三端都行；
// 调松 / 解除 kill switch 非手机会话回 403 `PHONE_REQUIRED`（壳按视图里的 `canLoosen` 决定给不给入口）。
import ky, { HTTPError } from "ky";

import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { API_BASE } from "../../contract/base";
import {
  TRADING_MODES,
  type KillSwitch,
  type TradingPolicy,
  type TradingPolicyDimension,
} from "../../domain/entities/tradingPolicy";
import type {
  TradingPolicyView,
  TradingUsageView,
} from "../../domain/value-objects/write/tradingPolicyProtocol";

export type TradingPolicyFailure =
  | "session_invalid"
  /** 调松 / 解除 kill switch 只在手机（`loosened` = 调松了哪些维度）。 */
  | "phone_required"
  /** 形状不对 / 越过平台上限（`field` 指出哪一项）。 */
  | "invalid_policy"
  | "unknown";

export class TradingPolicyError extends Error {
  readonly failure: TradingPolicyFailure;
  readonly field: string | null;
  readonly loosened: readonly TradingPolicyDimension[];

  constructor(
    failure: TradingPolicyFailure,
    detail: {
      readonly field?: string | null;
      readonly loosened?: readonly TradingPolicyDimension[];
    } = {},
  ) {
    super(`Bot trading policy request failed: ${failure}`);
    this.name = "TradingPolicyError";
    this.failure = failure;
    this.field = detail.field ?? null;
    this.loosened = detail.loosened ?? [];
  }
}

const NETWORKS = ["mainnet", "testnet"] as const;
const CLIENTS = ["mobile", "web", "desktop"] as const;

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function decodePolicy(value: unknown): TradingPolicy {
  if (
    isRecord(value) &&
    isOneOf(TRADING_MODES, value["mode"]) &&
    typeof value["maxOrderNotionalUsd"] === "string" &&
    typeof value["maxDailyNotionalUsd"] === "string" &&
    typeof value["maxDailyLossUsd"] === "string" &&
    isCount(value["dailyActionBudget"]) &&
    isCount(value["perMinuteActionLimit"]) &&
    (value["marketAllowlist"] === null ||
      (Array.isArray(value["marketAllowlist"]) &&
        value["marketAllowlist"].every((symbol) => typeof symbol === "string"))) &&
    typeof value["maxAdverseDeviationPct"] === "string" &&
    (value["maxLeverage"] === null || isCount(value["maxLeverage"]))
  )
    return {
      mode: value["mode"],
      maxOrderNotionalUsd: value["maxOrderNotionalUsd"],
      maxDailyNotionalUsd: value["maxDailyNotionalUsd"],
      maxDailyLossUsd: value["maxDailyLossUsd"],
      dailyActionBudget: value["dailyActionBudget"],
      perMinuteActionLimit: value["perMinuteActionLimit"],
      marketAllowlist: value["marketAllowlist"],
      maxAdverseDeviationPct: value["maxAdverseDeviationPct"],
      maxLeverage: value["maxLeverage"],
    };
  throw new TradingPolicyError("unknown");
}

function decodeKillSwitch(value: unknown): KillSwitch {
  if (
    isRecord(value) &&
    typeof value["engaged"] === "boolean" &&
    isNullableString(value["changedAt"]) &&
    (value["changedBy"] === null || isOneOf(CLIENTS, value["changedBy"]))
  )
    return {
      engaged: value["engaged"],
      changedAt: value["changedAt"],
      changedBy: value["changedBy"],
    };
  throw new TradingPolicyError("unknown");
}

function decodeUsage(value: unknown): TradingUsageView | null {
  if (value === null) return null;
  if (
    isRecord(value) &&
    isOneOf(NETWORKS, value["network"]) &&
    typeof value["day"] === "string" &&
    typeof value["dailyNotionalUsd"] === "string" &&
    isCount(value["dailyActions"])
  )
    return {
      network: value["network"],
      day: value["day"],
      dailyNotionalUsd: value["dailyNotionalUsd"],
      dailyActions: value["dailyActions"],
    };
  throw new TradingPolicyError("unknown");
}

export function decodeTradingPolicyView(body: unknown): TradingPolicyView {
  if (
    !isRecord(body) ||
    !isNullableString(body["updatedAt"]) ||
    typeof body["canLoosen"] !== "boolean"
  )
    throw new TradingPolicyError("unknown");
  return {
    policy: decodePolicy(body["policy"]),
    killSwitch: decodeKillSwitch(body["killSwitch"]),
    updatedAt: body["updatedAt"],
    defaults: decodePolicy(body["defaults"]),
    canLoosen: body["canLoosen"],
    usage: decodeUsage(body["usage"]),
  };
}

const TIMEOUT_MS = 15_000;

async function failureOf(error: unknown): Promise<TradingPolicyError> {
  if (error instanceof TradingPolicyError) return error;
  if (!(error instanceof HTTPError)) return new TradingPolicyError("unknown");
  if (error.response.status === 401) return new TradingPolicyError("session_invalid");
  const body: unknown = await error.response.json().catch(() => null);
  if (!isRecord(body)) return new TradingPolicyError("unknown");
  if (body["error"] === "PHONE_REQUIRED")
    return new TradingPolicyError("phone_required", {
      loosened: Array.isArray(body["loosened"])
        ? (body["loosened"].filter((key) => typeof key === "string") as TradingPolicyDimension[])
        : [],
    });
  if (body["error"] === "INVALID_POLICY")
    return new TradingPolicyError("invalid_policy", {
      field: typeof body["field"] === "string" ? body["field"] : null,
    });
  return new TradingPolicyError("unknown");
}

async function send(
  url: string,
  accessToken: string,
  init: { readonly method: "GET" | "PUT" | "POST"; readonly json?: unknown },
): Promise<TradingPolicyView> {
  try {
    const response = await ky(url, {
      method: init.method,
      headers: { authorization: `Bearer ${accessToken}` },
      ...(init.json === undefined ? {} : { json: init.json }),
      timeout: TIMEOUT_MS,
      retry: 0,
    });
    return decodeTradingPolicyView(await response.json());
  } catch (error) {
    throw await failureOf(error);
  }
}

export function fetchTradingPolicy(
  origin: string,
  accessToken: string,
): Promise<TradingPolicyView> {
  return send(`${origin}${API_BASE}/trading-policy`, accessToken, { method: "GET" });
}

export function saveTradingPolicy(
  origin: string,
  accessToken: string,
  policy: TradingPolicy,
): Promise<TradingPolicyView> {
  return send(`${origin}${API_BASE}/trading-policy`, accessToken, {
    method: "PUT",
    json: { policy },
  });
}

export function setKillSwitch(
  origin: string,
  accessToken: string,
  engaged: boolean,
): Promise<TradingPolicyView> {
  return send(`${origin}${API_BASE}/trading-policy/kill-switch`, accessToken, {
    method: "POST",
    json: { engaged },
  });
}
