/** @sigla/outcome/testing —— Outcome context 测试摆设；生产下单写入只能走 controller intent。 */
import type { InfoClient } from "@nktkas/hyperliquid";

import type { Network } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import type { OutcomeOrderExecutor } from "./application/order/executeOutcomeOrderTicket";
import type { OutcomeOrderDraft } from "./application/order/OutcomeOrderAssessment";
import {
  classifyOutcomeOrderReceipt,
  OUTCOME_WITHHELD_SUBMISSION,
} from "./application/order/outcomeOrderFeedback";
import type {
  OutcomeOrderTicketIntent,
  OutcomeOrderTicketTransitionContext,
} from "./application/order/outcomeOrderTicketReducer";
import {
  dispatchOutcomeOrderTicket,
  readOutcomeOrderTicketDraft,
  seedOutcomeOrderTicketDraft,
  subscribeOutcomeOrderTicketDraft,
} from "./application/order/ticket/outcomeOrderTicketState";
import { createOutcomeRuntime, type OutcomeRuntime } from "./headless/providers/outcomeRuntime";

// —— 实体 / 投影摆设（ADR-0323 §5：`.` 门只出类型，测试要 `new` / 投影的值走本门）——
export {
  OutcomeMarket,
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
} from "./domain/entities/OutcomeMarket";
export { OutcomeBalance } from "./domain/entities/OutcomeBalance";
export { OutcomeOpenOrder } from "./domain/entities/OutcomeOpenOrder";
export { OutcomeHistoricalOrder } from "./domain/entities/OutcomeHistoricalOrder";
export { OutcomeFill } from "./domain/entities/OutcomeFill";
export { OutcomeTicker } from "./domain/entities/OutcomeTicker";
export { buildOutcomeMarket } from "./application/browse/activeOutcomeMarket";
export {
  filterOutcomePositions,
  projectOutcomePositions,
} from "./application/account/projectOutcomePositions";
export { projectOutcomeCard } from "./application/browse/outcomeCard";
export { toOutcomeSelectorEntry } from "./application/market-selector/outcomeSelectorEntry";
// 活跃 slug 的真 store（进程级单例）：壳测试读它的写入记录 / 复位，不 mock 选择 hook。
export { outcomeActiveStore } from "./application/outcomeActiveStore";

export { resolveOutcomeOrderTicket } from "./application/order/resolveOutcomeOrderTicket";
export type { ResolveOutcomeOrderTicketInput } from "./application/order/resolveOutcomeOrderTicket";
export type { OutcomeOrderDraft } from "./application/order/OutcomeOrderAssessment";
export { OutcomeOrderTicketRuntime } from "./application/order/ticket/OutcomeOrderTicketRuntime";
export type { OutcomeOrderTicketReceived } from "./application/order/ticket/OutcomeOrderTicketRuntime";
// 真编排（离线 / 写口未就绪 / 抛错 / 回读收敛 → 回执）：壳测试摆写口桩用它，不 mock `run()`。
export { createOutcomeOrderExecutor } from "./application/order/executeOutcomeOrderTicket";

/** 下单执行器 fake（runtime / 壳测试注入）：缺省无写口——提交回 `notSent`、重查 `withheld`、无未决单。 */
export function createFakeOutcomeOrderExecutor(
  overrides: Partial<OutcomeOrderExecutor> = {},
): OutcomeOrderExecutor {
  const isUnresolved = overrides.isUnresolved ?? (() => false);
  return {
    execute: (vars) => Promise.resolve(classifyOutcomeOrderReceipt(vars, { kind: "unavailable" })),
    recheck: () => Promise.resolve(OUTCOME_WITHHELD_SUBMISSION),
    isUnresolved,
    // 锁态跟随 `isUnresolved` 覆写；fake 无账本，登记 / 解除空转。
    unresolvedControl: (side, outcomeSide) => ({
      isUnresolved: isUnresolved(side, outcomeSide()),
      register: () => undefined,
      resolve: () => undefined,
    }),
    ...overrides,
  };
}

export function seedOutcomeOrderDraft(partial: Partial<OutcomeOrderDraft> = {}): void {
  seedOutcomeOrderTicketDraft(partial);
}

export const outcomeOrderDraftTestDriver = {
  read: readOutcomeOrderTicketDraft,
  dispatch: (
    intent: OutcomeOrderTicketIntent,
    context: OutcomeOrderTicketTransitionContext | null = null,
  ): boolean => dispatchOutcomeOrderTicket(intent, context),
  subscribe: subscribeOutcomeOrderTicketDraft,
};

/** `InfoClient` 里 fake runtime 会被调到的读方法（wire 原样返回）。 */
type OutcomeInfoMethods = Pick<
  InfoClient,
  | "outcomeMeta"
  | "perpCategories"
  | "allMids"
  | "spotMetaAndAssetCtxs"
  | "spotClearinghouseState"
  | "frontendOpenOrders"
  | "historicalOrders"
  | "userFills"
  | "orderStatus"
  | "candleSnapshot"
>;

export interface TestOutcomeRuntimeOptions {
  /** 覆写 `/info` 读（wire 原样）；缺省：空 universe / 空余额 / 空挂单历史，其余读永不返回。 */
  readonly info?: { readonly [K in keyof OutcomeInfoMethods]?: (...args: never[]) => unknown };
  /** SDK 无具名方法的 `/info` type（`outcomeTemplates` / `settledOutcome`）；缺省拒绝（模板降级为空表）。 */
  readonly rawInfo?: (payload: { readonly type: string } & Record<string, unknown>) => unknown;
  /** WS 替身：测试经 `push(channel, params, data)` 推 `spotAssetCtxs` / `allMids` / `l2Book` 等帧。 */
  readonly subscriptions?: FakeSubscriptionClient;
  readonly network?: Network;
  readonly isOnline?: () => boolean;
}

const EMPTY_INFO: TestOutcomeRuntimeOptions["info"] = {
  outcomeMeta: () => Promise.resolve({ outcomes: [], questions: [] }),
  perpCategories: () => Promise.resolve([]),
  spotClearinghouseState: () => Promise.resolve({ balances: [] }),
  frontendOpenOrders: () => Promise.resolve([]),
  historicalOrders: () => Promise.resolve([]),
  userFills: () => Promise.resolve([]),
};

/**
 * 测试用 outcome runtime（壳测试经 `RuntimeRegistryProvider` + `bindRuntime(outcomeRuntimeSlot, …)` 注入）：
 * **真** runtime 装配（repository 解码 / feed / 盘口注册表都是生产代码），只把 HL 边界换成替身——`/info`
 * 读由 `info` 覆写喂 wire，WS 由 `subscriptions`（`FakeSubscriptionClient`）推帧。真 hook 据此算出读模型，
 * 不 mock hook 返回值。用到 React Query 的 hook 仍需测试自己包 `QueryClientProvider`。
 */
export function createTestOutcomeRuntime(options: TestOutcomeRuntimeOptions = {}): OutcomeRuntime {
  const overrides = { ...EMPTY_INFO, ...options.info };
  const rawInfo = options.rawInfo;
  const infoClient = new Proxy(
    {},
    {
      get: (_target, method: string) => {
        if (method === "config_") {
          return {
            transport: {
              request: (_endpoint: string, payload: { readonly type: string }) =>
                rawInfo === undefined
                  ? Promise.reject(new Error(`fake outcome info: no stub for ${payload.type}`))
                  : Promise.resolve().then(() => rawInfo(payload)),
            },
          };
        }
        const handler = (
          overrides as Record<string, ((...args: unknown[]) => unknown) | undefined>
        )[method];
        // 未摆的读永不返回：停在加载态，而不是拿一个编造的空值冒充 HL 回包。
        return handler ?? (() => new Promise<never>(() => undefined));
      },
    },
  ) as InfoClient;
  const subscriptions = options.subscriptions ?? new FakeSubscriptionClient();
  return createOutcomeRuntime({
    infoClient,
    ...subscriptions.realtime(),
    network: options.network ?? "testnet",
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: options.isOnline ?? (() => true),
  });
}

// 收藏的真 store（进程级单例）：壳测试读恢复 / 写回结果、复位，不 mock 装配函数。
export { outcomeFavoritesStore } from "./headless/stores/outcomeFavorites";
