/**
 * 测试用 Perps runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/perps")`，而是把它绑到 `perpsRuntimeSlot`
 * （或交给 `PerpsRuntimeProvider`），让**真 hook** 跑在假数据上。
 *
 * 装配与生产同一个 `createPerpsRuntime`，只把 HL 两端换成替身：
 *   - HTTP：`InfoClient` 是按方法名分派的 Proxy，未配的方法回空（列表 `[]` / 单值 `null`）；
 *     高层摆设（`markets` / `accountSummary` / `openOrders` / `fills` / `fundings` / `userFees`）直接落在
 *     repository 读口上，测试不必手搓 wire。
 *   - WS：`FakeSubscriptionClient`（`runtime.sdk`）；`assetCtxs` / `mids` / `clearinghouseStates` / `frames`
 *     摆的帧在对应 channel 订阅建立后自动推一次，之后要推新帧用 `runtime.sdk.push(method, params, data)`。
 *   - 账户五条链（摘要 / 挂单 / 成交 / funding / Active TWAP）：给了摆设的链，WS 订阅建立即推这份载荷、
 *     新鲜度恒 `fresh`，有 HTTP 源的四条兜底也读回同一份（TWAP 生产即纯 WS）——读 hook 拿到的就是摆设，不会闪回空。
 */
import type { InfoClient, SubscriptionClient } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";

import type { FreshnessSource, Network } from "@sigla/shared-kernel";
import {
  channelKey,
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import type { HlMarginTables } from "../domain/calculators/MMRCalculator";
import type {
  OpenOrder,
  TwapActive,
  UserFees,
  UserFill,
  UserFunding,
} from "../domain/entities/AccountDto";
import type { AccountSummary } from "../domain/entities/AccountSummary";
import type { AssetCtx } from "../domain/entities/AssetCtx";
import type {
  AggregatedMarketFundingRate,
  MarketFundingRange,
} from "../domain/entities/MarketFundingHistory";
import type { PerpMarket } from "../domain/entities/PerpMarket";
import { createPerpsRuntime, type PerpsRuntime } from "../headless/providers/perpsRuntime";
import type {
  PerpDexDto,
  PerpDexMultiverseDto,
} from "../infrastructure/catalog/perpDexMultiverseDto";

/** 一帧 WS 摆设：`method` / `params` 与 SDK 订阅调用同形（如 `{ method: "l2Book", params: { coin: "BTC" } }`）。 */
export interface TestPerpsFrame {
  readonly method: string;
  readonly params?: Record<string, unknown>;
  readonly data: unknown;
}

/** 市场摆设：实体或字段子集皆可（`coin` 必填，其余缺省 = 主 DEX、szDecimals 4、20x、cross 可用）。 */
export type TestPerpMarketSeed =
  | PerpMarket
  | {
      readonly coin: string;
      readonly szDecimals?: number;
      readonly maxLeverage?: number;
      readonly onlyIsolated?: boolean;
      readonly isDelisted?: boolean;
      readonly perpDex?: string | null;
      readonly marginMode?: string | null;
      /** 多档 margin tier（升序）；缺省 / 单档 = 退化单档（`maxLeverage`）。 */
      readonly marginTiers?: ReadonlyArray<{
        readonly lowerBound: BigNumber.Value;
        readonly maxLeverage: number;
      }>;
    };

export interface TestPerpsRuntimeOptions {
  /** 默认 `"testnet"`。 */
  readonly network?: Network;
  /**
   * perp 市场（全 multiverse，HIP-3 coin 写 `dex:COIN` 并给 `perpDex`）；不给 = 空 universe。
   * 🔴 `assetIndex` 按**各 DEX 内的给出顺序**重排（主 DEX = 下标，HIP-3 走 `hlAssetId`）；margin tiers 给了多档
   * （实体的 `marginTiers` 或摆设字段）就落成 `marginTables` 表，否则退化单档。
   */
  readonly markets?: ReadonlyArray<TestPerpMarketSeed>;
  /** 各 DEX 的抵押 token index（主 DEX key = `""`，缺省 0 = USDC）。 */
  readonly collateralTokens?: Readonly<Record<string, number>>;
  /** 市场元数据读失败（`useAllPerpMarkets().isError`）。 */
  readonly marketsError?: Error;
  /**
   * 逐 coin ctx（`activeAssetCtx` 帧，按 coin 订阅后推一次）；给了 `markets` 时同时摆一帧
   * `allDexsAssetCtxs`（按 universe 对齐，缺 ctx 的 coin 补零值 ctx）。
   */
  readonly assetCtxs?: Readonly<Record<string, AssetCtx>>;
  /** 主 DEX `allMids`（HIP-3 coin 按 `dex:` 前缀分到各自的 `allMids(dex)` 帧）。 */
  readonly mids?: Readonly<Record<string, string>>;
  /** 账户地址：`clearinghouseStates` 的 WS 帧挂在这个地址上（其余账户摆设对任意地址都回同一份）。 */
  readonly address?: string;
  /** 账户摘要（`useAccountSummary`）。 */
  readonly accountSummary?: AccountSummary;
  /** 挂单 DTO（`useOpenOrders`，与 HL `frontendOpenOrders` 同形）。 */
  readonly openOrders?: ReadonlyArray<OpenOrder>;
  /** 成交 DTO（`useUserFills`）。 */
  readonly fills?: ReadonlyArray<UserFill>;
  /** 资金费 DTO（`useFundingHistory` 最近一页）。 */
  readonly fundings?: ReadonlyArray<UserFunding>;
  /** Active TWAP DTO（`useTwapStates`）。 */
  readonly twapStates?: ReadonlyArray<TwapActive>;
  /**
   * 全 DEX 持仓 wire（`allDexsClearinghouseState.clearinghouseStates`：`[dex, clearinghouseState][]`，主 DEX = `""`），
   * 喂 `usePerpsDexPositions` / `usePerpsOpenPositions` / `usePerpsAccountRisk`。须同时给 `address`。
   */
  readonly clearinghouseStates?: ReadonlyArray<readonly [string, unknown]>;
  /** 用户费率（`useUserFees`）。 */
  readonly userFees?: UserFees;
  /** 其余 WS 首帧摆设（`l2Book` / `bbo` / `trades` / `activeAssetData` …）。 */
  readonly frames?: ReadonlyArray<TestPerpsFrame>;
  /**
   * 市场 Funding 历史（`useMarketFundingHistory`）：按 (coin, range) 回已聚合的序列；回 reject / 永不 resolve
   * 即错误 / 加载态。不给 = 走真 `MarketFundingHistoryQuery`（读 `info.fundingHistory`）。
   */
  readonly marketFundingHistory?: (
    coin: string,
    range: MarketFundingRange,
  ) => Promise<ReadonlyArray<AggregatedMarketFundingRate>>;
  /** 原始 `InfoClient` 方法替身（优先于默认空回）；高层摆设覆盖不到的读口用它。 */
  readonly info?: { readonly [method: string]: (...args: never[]) => unknown };
  readonly sdk?: FakeSubscriptionClient;
  readonly isOnline?: () => boolean;
  /** 公共行情 feed 离场宽限（生产注入 `PUBLIC_FEED_GRACE_MS`）；缺省 = 0（离场即释放）。 */
  readonly publicFeedGraceMs?: number;
}

export interface TestPerpsRuntime extends PerpsRuntime {
  /** WS 替身：`push` 推新帧、`activeKeys` 断言订阅。 */
  readonly sdk: FakeSubscriptionClient;
}

const ALWAYS_FRESH: FreshnessSource = {
  getSnapshot: () => "fresh",
  subscribe: () => () => undefined,
};

/** 未配的 InfoClient 读口：单值类回 null，其余回空列表。 */
const NULLISH_INFO_METHODS: ReadonlySet<string> = new Set([
  "l2Book",
  "orderStatus",
  "activeAssetData",
  "userFees",
]);

const EMPTY_MARGIN_SUMMARY = {
  accountValue: "0",
  totalNtlPos: "0",
  totalRawUsd: "0",
  totalMarginUsed: "0",
};

function emptyInfoResult(method: string): unknown {
  if (method === "metaAndAssetCtxs") return [{ universe: [], marginTables: [] }, []];
  if (method === "spotClearinghouseState") return { balances: [] };
  if (method === "clearinghouseState")
    return {
      marginSummary: EMPTY_MARGIN_SUMMARY,
      crossMarginSummary: EMPTY_MARGIN_SUMMARY,
      crossMaintenanceMarginUsed: "0",
      withdrawable: "0",
      assetPositions: [],
      time: 0,
    };
  return NULLISH_INFO_METHODS.has(method) ? null : [];
}

function createFakeInfoClient(overrides: TestPerpsRuntimeOptions["info"]): InfoClient {
  return new Proxy(
    {},
    {
      get: (_target, method: string) => {
        if (method === "then") return undefined;
        return (...args: never[]) => {
          const override = overrides?.[method];
          return Promise.resolve(override ? override(...args) : emptyInfoResult(method));
        };
      },
    },
  ) as InfoClient;
}

/** 市场摆设 → multiverse DTO：按 perpDex 分组（主 DEX 下标 0，HIP-3 按首次出现顺序 1, 2, …）。 */
function toMultiverseDto(
  markets: ReadonlyArray<TestPerpMarketSeed>,
  collateralTokens: Readonly<Record<string, number>>,
): PerpDexMultiverseDto {
  const byDex = new Map<string | null, TestPerpMarketSeed[]>([[null, []]]);
  for (const market of markets) {
    const dex = market.perpDex ?? null;
    const list = byDex.get(dex) ?? [];
    list.push(market);
    byDex.set(dex, list);
  }
  const dexes: PerpDexDto[] = [...byDex.entries()].map(([perpDex, list], dexIndex) => {
    // 多档 tier 落成 HL `marginTables`：表 id 取 > 50 的序号（≤ 50 的 id 在 HL 语义里即 maxLeverage）。
    const marginTables: Array<HlMarginTables[number]> = [];
    const universe = list.map((market) => {
      const tiers = market.marginTiers ?? [];
      let marginTableId: number | undefined;
      if (tiers.length > 1) {
        marginTableId = 51 + marginTables.length;
        marginTables.push([
          marginTableId,
          {
            marginTiers: tiers.map((tier) => ({
              lowerBound: new BigNumber(tier.lowerBound).toFixed(),
              maxLeverage: tier.maxLeverage,
            })),
          },
        ]);
      }
      return {
        name: market.coin,
        szDecimals: market.szDecimals ?? 4,
        maxLeverage: market.maxLeverage ?? 20,
        onlyIsolated: market.onlyIsolated ?? false,
        isDelisted: market.isDelisted ?? false,
        ...(market.marginMode == null ? {} : { marginMode: market.marginMode }),
        ...(marginTableId === undefined ? {} : { marginTableId }),
      };
    });
    return {
      perpDex,
      dexIndex,
      collateralToken: collateralTokens[perpDex ?? ""] ?? 0,
      universe,
      marginTables,
    };
  });
  return { dexes, dexRosterComplete: true };
}

const ZERO_CTX: AssetCtx = {
  dayNtlVlm: "0",
  funding: "0",
  openInterest: "0",
  prevDayPx: "0",
  markPx: "0",
  midPx: null,
  oraclePx: "0",
  premium: null,
};

/** ctx / mids / 持仓摆设 → WS 首帧。 */
function seedFrames(
  options: TestPerpsRuntimeOptions,
  multiverse: PerpDexMultiverseDto | undefined,
): TestPerpsFrame[] {
  const frames: TestPerpsFrame[] = [];
  const ctxs = options.assetCtxs ?? {};
  for (const [coin, ctx] of Object.entries(ctxs)) {
    frames.push({ method: "activeAssetCtx", params: { coin }, data: { coin, ctx } });
  }
  if (options.assetCtxs !== undefined && multiverse !== undefined) {
    frames.push({
      method: "allDexsAssetCtxs",
      data: {
        ctxs: multiverse.dexes.map((dex) => [
          dex.perpDex ?? "",
          dex.universe.map((item) => ctxs[item.name] ?? ZERO_CTX),
        ]),
      },
    });
  }
  if (options.mids !== undefined) {
    const byDex = new Map<string | undefined, Record<string, string>>();
    for (const [coin, px] of Object.entries(options.mids)) {
      const dex = coin.includes(":") ? coin.slice(0, coin.indexOf(":")) : undefined;
      byDex.set(dex, { ...byDex.get(dex), [coin]: px });
    }
    for (const [dex, mids] of byDex) {
      frames.push({
        method: "allMids",
        ...(dex === undefined ? {} : { params: { dex } }),
        data: { mids },
      });
    }
  }
  if (options.clearinghouseStates !== undefined) {
    if (options.address === undefined)
      throw new Error("createTestPerpsRuntime: clearinghouseStates requires address");
    frames.push({
      method: "allDexsClearinghouseState",
      params: { user: options.address },
      data: { user: options.address, clearinghouseStates: options.clearinghouseStates },
    });
  }
  return frames;
}

/** 订阅建立后补推摆好的首帧（异步一拍，等 transport 把 listener 挂上）。 */
function withSeedFrames(
  sdk: FakeSubscriptionClient,
  frames: ReadonlyArray<TestPerpsFrame>,
): SubscriptionClient {
  const byKey = new Map(frames.map((frame) => [channelKey(frame.method, frame.params), frame]));
  const client = sdk.client as unknown as Record<string, unknown>;
  return new Proxy(client, {
    get: (target, method: string) => {
      const original = target[method];
      if (typeof original !== "function" || method === "config_") return original;
      return (...args: unknown[]) => {
        const result = (original as (...a: unknown[]) => Promise<unknown>)(...args);
        const callbackIndex = args.findLastIndex((arg) => typeof arg === "function");
        const params =
          callbackIndex > 0 ? (args[0] as Record<string, unknown> | undefined) : undefined;
        const frame = byKey.get(channelKey(method, params));
        if (frame !== undefined) {
          void result.then(() => sdk.push(frame.method, frame.params, frame.data));
        }
        return result;
      };
    },
  }) as unknown as SubscriptionClient;
}

/** 订阅即推一份载荷（下一拍），退订后不再推。 */
function pushOnSubscribe<T>(payload: T, push: (payload: T) => void): () => void {
  let active = true;
  queueMicrotask(() => {
    if (active) push(payload);
  });
  return () => {
    active = false;
  };
}

/**
 * 账户五条链：摆了的链改由摆设驱动（WS 订阅即推 + 新鲜度恒 fresh）；有 HTTP 源的四条（摘要 / 挂单 / 成交 / funding）
 * HTTP 兜底也回同一份。Active TWAP（`twapStates`）在生产里就是纯 WS、无 HTTP 源，故只接订阅。
 */
function seedAccount(runtime: PerpsRuntime, options: TestPerpsRuntimeOptions): void {
  const { sub, info } = runtime;
  const summary = options.accountSummary;
  if (summary !== undefined) {
    sub.subscribeAccountSummary = (_addr, cb) => pushOnSubscribe(summary, cb);
    sub.accountSummaryFreshness = () => ALWAYS_FRESH;
    info.getAccountState = () => Promise.resolve(summary);
  }
  const openOrders = options.openOrders;
  if (openOrders !== undefined) {
    sub.subscribeOpenOrders = (_addr, cb) => pushOnSubscribe(openOrders, cb);
    sub.openOrdersFreshness = () => ALWAYS_FRESH;
    info.getOpenOrders = () => Promise.resolve(openOrders);
  }
  const fills = options.fills;
  if (fills !== undefined) {
    sub.subscribeUserFills = (_addr, cb) => pushOnSubscribe(fills, (items) => cb(items, true));
    sub.userFillsFreshness = () => ALWAYS_FRESH;
    info.getUserFills = () => Promise.resolve(fills);
  }
  const fundings = options.fundings;
  if (fundings !== undefined) {
    sub.subscribeUserFundings = (_addr, cb) => pushOnSubscribe(fundings, cb);
    sub.userFundingsFreshness = () => ALWAYS_FRESH;
    info.getUserFunding = () => Promise.resolve(fundings);
  }
  const twapStates = options.twapStates;
  if (twapStates !== undefined) {
    sub.subscribeTwapStates = (_addr, cb) => pushOnSubscribe(twapStates, cb);
    sub.twapStatesFreshness = () => ALWAYS_FRESH;
  }
  const userFees = options.userFees;
  if (userFees !== undefined) info.getUserFees = () => Promise.resolve(userFees);
}

export function createTestPerpsRuntime(options: TestPerpsRuntimeOptions = {}): TestPerpsRuntime {
  const sdk = options.sdk ?? new FakeSubscriptionClient();
  const network = options.network ?? "testnet";
  const multiverse =
    options.markets === undefined
      ? undefined
      : toMultiverseDto(options.markets, options.collateralTokens ?? {});
  const realtime = sdk.realtime();
  const runtime = createPerpsRuntime({
    infoClient: createFakeInfoClient(options.info),
    subscriptionClient: withSeedFrames(sdk, [
      ...seedFrames(options, multiverse),
      ...(options.frames ?? []),
    ]),
    transport: realtime.transport,
    rawBookSource: realtime.rawBookSource,
    network,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: options.isOnline ?? (() => true),
    publicFeedGraceMs: options.publicFeedGraceMs,
  });

  // 高层摆设直接落在 repository 读口上（实例方法覆盖，runtime 内各 feed 经实例调用，同样生效）。
  if (multiverse !== undefined || options.marketsError !== undefined) {
    const dto = multiverse ?? toMultiverseDto([], options.collateralTokens ?? {});
    runtime.info.getPerpDexMultiverseDto = () =>
      options.marketsError === undefined
        ? Promise.resolve(dto)
        : Promise.reject(options.marketsError);
  }
  seedAccount(runtime, options);
  const fundingHistory = options.marketFundingHistory;
  if (fundingHistory !== undefined)
    runtime.marketFundingHistory.load = (coin, range) => fundingHistory(coin, range);

  return { ...runtime, sdk };
}
