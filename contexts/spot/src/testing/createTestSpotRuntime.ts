/**
 * 测试用 Spot runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/spot")`，而是把它绑到 `spotRuntimeSlot`，
 * 让**真 hook** 跑在假数据上。
 *
 * 装配与生产同一个 `createSpotRuntime`，只把 HL 两端换成替身：
 *   - HTTP：`InfoClient` 是按方法名分派的 Proxy，未配的方法回空（列表 `[]` / 单值 `null`）；
 *     高层摆设（`markets` / `tokens` / `balances`）直接落在 repository 读口上，测试不必手搓 wire。
 *   - WS：`FakeSubscriptionClient`（`runtime.sdk`）；`frames` 里摆的帧在对应 channel 订阅建立后自动推一次，
 *     之后要推新帧用 `runtime.sdk.push(method, params, data)`。
 */
import type { InfoClient, SubscriptionClient } from "@nktkas/hyperliquid";

import type { Network } from "@sigla/shared-kernel";
import {
  channelKey,
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import type { SpotAccountStateFields } from "../domain/account/SpotAccountState";
import type { SpotBalanceFields } from "../domain/entities/SpotBalance";
import type { SpotMarketFields } from "../domain/entities/SpotMarket";
import type { SpotAssetCtx } from "../domain/SpotAssetCtx";
import { createSpotRuntime, type SpotRuntime } from "../headless/providers/spotRuntime";
import type {
  SpotMarketFieldsDto,
  SpotTokenMetadata,
} from "../infrastructure/catalog/spotMetadataDto";

/** 一帧 WS 摆设：`method` / `params` 与 SDK 订阅调用同形（如 `{ method: "l2Book", params: { coin: "@1" } }`）。 */
export interface TestSpotFrame {
  readonly method: string;
  readonly params?: Record<string, unknown>;
  readonly data: unknown;
}

export interface TestSpotRuntimeOptions {
  /** 默认 `"testnet"`。 */
  readonly network?: Network;
  /** spot 市场元数据（实体或字段皆可）；不给 = 空 universe。 */
  readonly markets?: ReadonlyArray<SpotMarketFields>;
  readonly tokens?: ReadonlyArray<SpotTokenMetadata>;
  /** 元数据读失败（`useSpotMarkets().isError`）。 */
  readonly marketsError?: Error;
  /** 任一地址的 spot 余额快照（HTTP `spotClearinghouseState` 同口径字段）。 */
  readonly balances?: ReadonlyArray<SpotBalanceFields>;
  /** 余额快照的 PM 风险字段。 */
  readonly accountState?: Partial<Omit<SpotAccountStateFields, "balances">>;
  /** 余额读失败（`useSpotBalanceList().isError`）。 */
  readonly accountError?: Error;
  /**
   * 全市场 ctx（`spotAssetCtxs` 帧 + 各 coin 的 `activeSpotAssetCtx` 帧）；订阅建立后自动推一次。
   * `ctx.coin` 是 wsCoin。
   */
  readonly assetCtxs?: ReadonlyArray<SpotAssetCtx>;
  /** 其余 WS 首帧摆设（`allMids` / `l2Book` / `bbo` / `trades` / `openOrders` …）。 */
  readonly frames?: ReadonlyArray<TestSpotFrame>;
  /** 原始 `InfoClient` 方法替身（优先于默认空回）；高层摆设覆盖不到的读口用它。 */
  readonly info?: { readonly [method: string]: (...args: never[]) => unknown };
  readonly sdk?: FakeSubscriptionClient;
  readonly isOnline?: () => boolean;
}

export interface TestSpotRuntime extends SpotRuntime {
  /** WS 替身：`push` 推新帧、`activeKeys` 断言订阅。 */
  readonly sdk: FakeSubscriptionClient;
}

/** 未配的 InfoClient 读口：单值类回 null，其余回空列表。 */
const NULLISH_INFO_METHODS: ReadonlySet<string> = new Set([
  "l2Book",
  "orderStatus",
  "borrowLendUserState",
  "tokenDetails",
]);

function emptyInfoResult(method: string): unknown {
  if (method === "spotMetaAndAssetCtxs") return [{ universe: [], tokens: [] }, []];
  if (method === "spotClearinghouseState") return { balances: [] };
  return NULLISH_INFO_METHODS.has(method) ? null : [];
}

function createFakeInfoClient(overrides: TestSpotRuntimeOptions["info"]): InfoClient {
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

/** `SpotMarket` 的显示名是 `#` 私有字段 + getter，展开拿不到；逐字段抄成 DTO。 */
function toMarketDto(market: SpotMarketFields): SpotMarketFieldsDto {
  return {
    name: market.name,
    tokenIdx: market.tokenIdx,
    assetIndex: market.assetIndex,
    wsCoin: market.wsCoin,
    szDecimals: market.szDecimals,
    quote: market.quote,
    quoteTokenIdx: market.quoteTokenIdx,
    tokenId: market.tokenId,
    isCanonical: market.isCanonical,
    isStrict: market.isStrict,
    baseDisplayName: market.baseDisplayName ?? market.name,
    quoteDisplayName: market.quoteDisplayName ?? market.quote,
    // 缺省 = 未知：实体构造对 undefined 不落字段，与生产 DTO 行为一致。
    baseWeiDecimals: market.baseWeiDecimals as number,
  };
}

/** 订阅建立后补推摆好的首帧（异步一拍，等 transport 把 listener 挂上）。 */
function withSeedFrames(
  sdk: FakeSubscriptionClient,
  frames: ReadonlyArray<TestSpotFrame>,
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

export function createTestSpotRuntime(options: TestSpotRuntimeOptions = {}): TestSpotRuntime {
  const sdk = options.sdk ?? new FakeSubscriptionClient();
  const network = options.network ?? "testnet";
  const ctxFrames: TestSpotFrame[] =
    options.assetCtxs === undefined
      ? []
      : [
          { method: "spotAssetCtxs", data: options.assetCtxs },
          ...options.assetCtxs.map((ctx) => ({
            method: "activeSpotAssetCtx",
            params: { coin: ctx.coin },
            data: { coin: ctx.coin, ctx },
          })),
        ];
  const realtime = sdk.realtime();
  const runtime = createSpotRuntime({
    infoClient: createFakeInfoClient(options.info),
    subscriptionClient: withSeedFrames(sdk, [...ctxFrames, ...(options.frames ?? [])]),
    transport: realtime.transport,
    rawBookSource: realtime.rawBookSource,
    network,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: options.isOnline ?? (() => true),
  });

  // 高层摆设直接落在 repository 读口上（实例方法覆盖，runtime 内各 feed 经实例调用，同样生效）。
  if (options.markets !== undefined || options.tokens !== undefined || options.marketsError) {
    const markets = (options.markets ?? []).map(toMarketDto);
    const tokens = options.tokens ?? [];
    runtime.info.getSpotMetadataDto = () =>
      options.marketsError === undefined
        ? Promise.resolve({ markets, tokens })
        : Promise.reject(options.marketsError);
  }
  if (
    options.balances !== undefined ||
    options.accountState !== undefined ||
    options.accountError
  ) {
    const state: SpotAccountStateFields = {
      tokenToPortfolioBorrowRatio: [],
      ...options.accountState,
      balances: options.balances ?? [],
    };
    runtime.account.getSpotAccountState = () =>
      options.accountError === undefined
        ? Promise.resolve(state)
        : Promise.reject(options.accountError);
  }

  return { ...runtime, sdk };
}
