/* eslint-disable import-x/no-relative-packages -- spike 不进 workspace，解析不到 @sigla/strategy 的门；直接取产品源码，才验得到真实链路 */
import assert from "node:assert/strict";
import { runInThisContext } from "node:vm";

import { compileVersionSource } from "../../../contexts/strategy/src/application/strategyScripts";
import { roundPriceAgainstUser } from "../../../contexts/strategy/src/domain/ledger/fills";
import { ensureLiveExitOrders } from "../../../contexts/strategy/src/domain/live/exits";
import {
  emptyLiveLedger,
  LiveLedger,
  type LiveLedgerSnapshot,
} from "../../../contexts/strategy/src/domain/live/ledger";
import type { LivePlannedAction } from "../../../contexts/strategy/src/domain/live/planner";
import { bindCompiledScript } from "../../../contexts/strategy/src/domain/script/compiledScript";
import type { StrategyIntent } from "../../../contexts/strategy/src/domain/signal/dsl";
import { createSignalRuntime } from "../../../contexts/strategy/src/domain/signal/runtime";
import type { MarketSpec } from "../../../contexts/strategy/src/domain/value-objects/marketData";

/* eslint-enable import-x/no-relative-packages -- 产品源码只从这里进 */

// SIG-199 testnet 实测的策略侧：全是产品代码。结构化定义 → 编译 → 信号运行时（`strategy.adjust_exits`）→ `LiveLedger.declare`
// → `ensureLiveExitOrders`（撤旧单 + 新的 position_tpsl）。探针只把最后算出的写翻成 HL action。

export { emptyLiveLedger, ensureLiveExitOrders, LiveLedger, roundPriceAgainstUser };
export type { LivePlannedAction, MarketSpec };

// ── 产品侧：结构化策略 ────────────────────────────────────────────────────────────────

/** 开多带 3% 止损、5% 止盈；离场单管理：止损收紧到均价下方 1%，或（止损规则不成立时）止盈改到均价上方 2%。 */
export const DEFINITION = {
  schemaVersion: 1,
  parameters: [
    { id: "ceiling", title: "Buy below", kind: "float", defval: 10_000_000 },
    { id: "stopTrigger", title: "Stop trigger", kind: "float", defval: -100 },
    { id: "targetTrigger", title: "Target trigger", kind: "float", defval: -100 },
  ],
  observations: [
    { id: "close", kind: "price", field: "close" },
    { id: "gain", kind: "gainSinceEntry" },
  ],
  rules: {
    entryExit: [
      {
        id: "buy",
        condition: {
          kind: "compare",
          op: "lt",
          left: { kind: "observation", id: "close" },
          right: { kind: "parameter", id: "ceiling" },
        },
        action: {
          kind: "open",
          direction: "long",
          entryId: "L",
          exit: {
            id: "L-exit",
            stopLoss: { kind: "percent", value: 3 },
            takeProfit: { kind: "percent", value: 5 },
          },
        },
      },
    ],
    exitManagement: [
      {
        id: "tighten",
        condition: {
          kind: "compare",
          op: "gte",
          left: { kind: "observation", id: "gain" },
          right: { kind: "parameter", id: "stopTrigger" },
        },
        action: { kind: "moveStop", to: { kind: "percent", side: "loss", value: 1 } },
      },
      {
        id: "target",
        condition: {
          kind: "compare",
          op: "gte",
          left: { kind: "observation", id: "gain" },
          right: { kind: "parameter", id: "targetTrigger" },
        },
        action: { kind: "moveTakeProfit", to: { kind: "percent", value: 2 } },
      },
    ],
  },
};

function compiledScript() {
  const content = compileVersionSource({ definition: DEFINITION });
  if (!content.ok) throw new Error(`definition rejected: ${JSON.stringify(content)}`);
  return bindCompiledScript(
    runInThisContext(`(${content.compiled.compiled})`, { filename: "sig-199.js" }) as (
      ...globals: unknown[]
    ) => void,
  );
}

/** 用当前价当一根收盘求值一次（参数可覆盖），返回发出的意图。 */
export function evaluate(
  close: number,
  ledger: LiveLedger,
  params: Record<string, number> = {},
): readonly StrategyIntent[] {
  const runtime = createSignalRuntime(compiledScript(), params);
  const bar = { open: close, high: close, low: close, close, volume: 1 };
  return runtime.evaluate(bar, ledger.view(String(close)));
}

/** 走产品的实盘规划：声明离场单 → 按声明算交易所上的仓位级止盈止损。 */
export function plan(ledger: LiveLedger, intents: readonly StrategyIntent[], market: MarketSpec) {
  for (const intent of intents) if (intent.kind === "exit") ledger.declare(intent);
  return ensureLiveExitOrders(ledger.snapshot(), market, null);
}

export function withPosition(
  snapshot: LiveLedgerSnapshot,
  size: string,
  entryPrice: string,
): LiveLedgerSnapshot {
  return {
    ...snapshot,
    position: {
      entryId: "L",
      direction: "long",
      size,
      entryTime: Date.now(),
      entryPrice,
      entryHlFee: "0",
      entryBuilderFee: "0",
      entryReason: null,
      funding: "0",
      lowest: entryPrice,
      highest: entryPrice,
    },
  };
}

/** 成功挂上仓位级止盈止损后，按回执记下单号与已挂声明（同 `applyLiveReceipt` 的口径，简化）。 */
export function protect(
  snapshot: LiveLedgerSnapshot,
  action: LivePlannedAction,
  orders: readonly { readonly oid: number; readonly role: "tp" | "sl" }[],
): LiveLedgerSnapshot {
  return {
    ...snapshot,
    orders: orders.map(({ oid, role }) => ({ oid, role, cloid: null, intentId: "L-exit" })),
    protection: { ...snapshot.protection, tpsl: action.protection?.signature ?? null },
  };
}

/** 不联网：用假仓位走一遍产品链路，确认三步各自规划出的写。 */
export function selfTest() {
  const COIN = "BTC";
  const spec = { coin: COIN, szDecimals: 5, maxLeverage: 40 } as MarketSpec;
  let ledger = new LiveLedger(emptyLiveLedger("1000"));
  const opened = evaluate(100_000, ledger);
  assert.deepEqual(
    opened.map((intent) => intent.kind),
    ["entry", "exit"],
  );
  for (const intent of opened) if (intent.kind === "exit") ledger.declare(intent);
  ledger = new LiveLedger(withPosition(ledger.snapshot(), "0.00012", "100000"));
  const first = ensureLiveExitOrders(ledger.snapshot(), spec, null);
  assert.deepEqual(
    first.actions.map(({ action }) => action),
    [{ kind: "position_tpsl", coin: COIN, tpTriggerPx: "105000", slTriggerPx: "97000" }],
  );
  ledger = new LiveLedger(
    protect(ledger.snapshot(), first.actions[0]!, [
      { oid: 1, role: "sl" },
      { oid: 2, role: "tp" },
    ]),
  );
  const tightened = plan(ledger, evaluate(100_100, ledger), spec);
  assert.deepEqual(
    tightened.actions.map(({ action }) => action),
    [
      { kind: "position_tpsl", coin: COIN, tpTriggerPx: "105000", slTriggerPx: "99000" },
      { kind: "cancel", coin: COIN, oids: [1, 2] },
    ],
  );
  ledger = new LiveLedger(
    protect(ledger.snapshot(), tightened.actions[0]!, [
      { oid: 3, role: "sl" },
      { oid: 4, role: "tp" },
    ]),
  );
  const target = plan(ledger, evaluate(100_100, ledger, { "Stop trigger": 1e9 }), spec);
  assert.deepEqual(
    target.actions.map(({ action }) => action),
    [
      { kind: "position_tpsl", coin: COIN, tpTriggerPx: "102000", slTriggerPx: "99000" },
      { kind: "cancel", coin: COIN, oids: [3, 4] },
    ],
  );
  ledger = new LiveLedger(
    protect(ledger.snapshot(), target.actions[0]!, [
      { oid: 5, role: "sl" },
      { oid: 6, role: "tp" },
    ]),
  );
  // 止损规则再次成立，但止损已在均价下方 1%（只收紧）：不发单
  assert.deepEqual(plan(ledger, evaluate(100_100, ledger), spec).actions, []);
  process.stdout.write("self-test: passed\n");
}
