/* eslint-disable import-x/no-relative-packages -- spike 不进 workspace，解析不到 @sigla/strategy 的门；直接取产品源码，才验得到真实链路 */
import assert from "node:assert/strict";
import { runInThisContext } from "node:vm";

import BigNumber from "bignumber.js";

import { compileVersionSource } from "../../../contexts/strategy/src/application/strategyScripts";
import { restorePosition } from "../../../contexts/strategy/src/domain/ledger/ledgerSnapshot";
import {
  isolatedPositionMargin,
  ledgerMarginTiers,
  liquidationPrice,
} from "../../../contexts/strategy/src/domain/ledger/margin";
import { ensureLiveExitOrders } from "../../../contexts/strategy/src/domain/live/exits";
import { emptyLiveLedger, LiveLedger } from "../../../contexts/strategy/src/domain/live/ledger";
import {
  keyLiveActions,
  planLiveWrites,
  type LivePlannedWrite,
} from "../../../contexts/strategy/src/domain/live/planner";
import { applyLiveReceipt } from "../../../contexts/strategy/src/domain/live/receipts";
import type { LiveWriteOutcome } from "../../../contexts/strategy/src/domain/live/write";
import { bindCompiledScript } from "../../../contexts/strategy/src/domain/script/compiledScript";
import type { OrderIntent } from "../../../contexts/strategy/src/domain/signal/dsl";
import { createSignalRuntime } from "../../../contexts/strategy/src/domain/signal/runtime";
import {
  singleMarginTier,
  type MarketSpec,
} from "../../../contexts/strategy/src/domain/value-objects/marketData";

/* eslint-enable import-x/no-relative-packages -- 产品源码只从这里进 */

// SIG-205 testnet 实测的策略侧：全是产品代码。结构化定义（开多带整仓止盈止损、加仓、减仓）→ 编译 → 信号运行时 →
// `planLiveWrites`（加仓 = 同向非只减仓 IOC、减仓 = 只减仓 IOC）→ 回执经 `applyLiveReceipt` 记进 `LiveLedger` →
// `ensureLiveExitOrders`（加减仓后整仓止盈止损不重挂）。探针只把写翻成 HL action、把 HL 回执翻回契约回执。

export { emptyLiveLedger, ensureLiveExitOrders, keyLiveActions, LiveLedger };
export type { LivePlannedWrite, LiveWriteOutcome, MarketSpec };

export const LEVERAGE = 5;

const size = { kind: "parameter", id: "size" } as const;
const close = { kind: "observation", id: "close" } as const;
const below = (id: string) =>
  ({ kind: "compare", op: "lt", left: close, right: { kind: "parameter", id } }) as const;

/** 收盘价低于各自的阈值就成立：用参数覆盖决定这一根哪条规则成立（缺省都不成立，只有开仓成立）。 */
export const DEFINITION = {
  schemaVersion: 1,
  parameters: [
    { id: "size", title: "Size", kind: "float", defval: 0.17 },
    { id: "ceiling", title: "Buy below", kind: "float", defval: 10_000_000 },
    { id: "add", title: "Add below", kind: "float", defval: -1 },
    { id: "trim", title: "Trim below", kind: "float", defval: -1 },
  ],
  observations: [{ id: "close", kind: "price", field: "close" }],
  rules: {
    entryExit: [
      {
        id: "trim",
        condition: below("trim"),
        action: { kind: "reduce", entryId: "L", percent: 50, reason: "Trim half" },
      },
      {
        id: "add",
        condition: below("add"),
        action: { kind: "add", entryId: "L", size: { kind: "fixed", value: size } },
      },
      {
        id: "buy",
        condition: below("ceiling"),
        action: {
          kind: "open",
          direction: "long",
          entryId: "L",
          size: { kind: "fixed", value: size },
          exit: {
            id: "L-exit",
            stopLoss: { kind: "percent", value: 10 },
            takeProfit: { kind: "percent", value: 10 },
          },
        },
      },
    ],
  },
};

function compiledScript() {
  const content = compileVersionSource({ definition: DEFINITION });
  if (!content.ok) throw new Error(`definition rejected: ${JSON.stringify(content)}`);
  return bindCompiledScript(
    runInThisContext(`(${content.compiled.compiled})`, { filename: "sig-205.js" }) as (
      ...globals: unknown[]
    ) => void,
  );
}

/** 用当前价当一根收盘求值一次（参数可覆盖），返回发出的下单意图。 */
export function evaluate(
  price: string,
  ledger: LiveLedger,
  params: Record<string, number>,
): OrderIntent[] {
  const runtime = createSignalRuntime(compiledScript(), params);
  const value = Number(price);
  const bar = { open: value, high: value, low: value, close: value, volume: 1 };
  return runtime
    .evaluate(bar, ledger.view(price))
    .filter((intent): intent is OrderIntent => intent.kind !== "notify");
}

/** 收盘规划：先声明离场单（同 liveAdvance 的逐条处理），再按意图规划下单。 */
export function plan(
  ledger: LiveLedger,
  intents: readonly OrderIntent[],
  market: MarketSpec,
  close: string,
  seq: number,
) {
  for (const intent of intents) if (intent.kind === "exit") ledger.declare(intent);
  return planLiveWrites({
    deploymentId: "sig-205-probe",
    barOpenTime: Date.now(),
    coin: market.coin,
    leverage: LEVERAGE,
    equity: ledger.equity(close).toFixed(),
    seq,
    intents,
    ledger: ledger.snapshot(),
    market,
    close,
  });
}

/** 按产品公式算账本仓位的逐仓保证金与强平价（只看本仓逐仓保证金与分档，HL liquidations 文档公式）。 */
export function ledgerMargin(ledger: LiveLedger, market: MarketSpec) {
  const stored = ledger.snapshot().position;
  assert(stored !== null, "账本没有仓位");
  const position = restorePosition(stored);
  const margin = isolatedPositionMargin(position, new BigNumber(LEVERAGE));
  const liquidation = liquidationPrice({
    direction: position.direction,
    size: position.size,
    entryPrice: position.entryPrice,
    isolatedMargin: margin,
    tiers: ledgerMarginTiers(market.marginTiers),
  });
  return {
    size: position.size.toFixed(),
    entryPrice: position.entryPrice.toFixed(),
    isolatedMargin: margin.toFixed(),
    liquidationPrice: liquidation?.toFixed() ?? null,
  };
}

/** 产品强平价公式（只看本仓逐仓保证金与分档）代入给定的数量、均价与逐仓保证金。 */
export function liquidationFromMargin(
  position: { readonly size: string; readonly entryPrice: string; readonly isolatedMargin: string },
  market: MarketSpec,
  direction: "long" | "short" = "long",
): string | null {
  return (
    liquidationPrice({
      direction,
      size: new BigNumber(position.size),
      entryPrice: new BigNumber(position.entryPrice),
      isolatedMargin: new BigNumber(position.isolatedMargin),
      tiers: ledgerMarginTiers(market.marginTiers),
    })?.toFixed() ?? null
  );
}

export function applyReceipt(
  ledger: LiveLedger,
  write: LivePlannedWrite,
  outcome: LiveWriteOutcome,
) {
  return applyLiveReceipt(ledger, write, outcome, Date.now());
}

export function marketSpec(coin: string, szDecimals: number, maxLeverage: number): MarketSpec {
  return { coin, szDecimals, maxLeverage, marginTiers: singleMarginTier(maxLeverage) };
}
