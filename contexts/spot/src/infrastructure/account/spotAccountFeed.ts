/**
 * spotAccountFeed —— 用户 spot 余额帧下沉 feed store（ADR-0129 决策 3）。
 *
 * 机制（retain/release refcount · rAF latest-wins 合帧 · display 需求闸 · WS↔HTTP 互斥 ·
 * 按 transport 新鲜度接管兜底（ADR-0324）· 退避与判错门 · 写后回读）全部由 kernel 的 `defineAccountFeed` 内化；
 * 本文件只声明这条 channel 的**领域部分**：订哪条流、兜底读哪个端点、帧怎么合进载荷。
 *
 * 两条源**同口径**：WS `spotState` 与 HTTP `spotClearinghouseState` 余额与 PM 风险字段逐字相同
 * （SIGLA-702 双网实测；SIGLA-704 testnet PM 账户对拍）。每帧都是全量快照，**整份替换**——
 * 缺 PM 字段即该账户没有 PM 数据（非 PM 账户），不沿用上一帧，否则切出 PM 后会残留旧风险值。
 *
 * WS 一旦在推帧，在途 HTTP 结果直接丢弃、轮询停摆、写后回读也不打 HTTP：HTTP 响应可能比
 * 已到的 WS 帧更旧，落地即倒退。（互斥由原语执行。）
 *
 * 帧到达即解码成 `SpotAccountState`（一帧一次），下游 selector 拿到的是成品读模型——
 * 「每 render `new SpotAccountState(...)`」那条路径由此结构性消失。
 */
import type { StoreApi } from "zustand/vanilla";

import {
  defineAccountFeed,
  type AccountFeed,
  type AccountFeedStatus,
  type Address,
  type FeedView,
  type FreshnessSource,
  type Network,
  type Unsubscribe,
} from "@sigla/shared-kernel";

import {
  SpotAccountState,
  type SpotAccountStateFields,
} from "../../domain/account/SpotAccountState";
import type { SpotBalanceFields } from "../../domain/entities/SpotBalance";

/** WS 不在推帧时的 HTTP 兜底节奏。 */
const FALLBACK_POLL_MS = 60_000;

/** 本 channel 的载荷；状态位（isLoading / isError / freshness）归原语。 */
interface SpotAccountPayload {
  /** 当帧账户读模型；`undefined` = 还没有任何一份快照。 */
  readonly account: SpotAccountState | undefined;
  /** 解码出 `account` 的 wire 快照：只供 reduce 判「新帧与本帧逐字相同」。 */
  readonly snapshot: SpotAccountStateFields | undefined;
}

/** 逐字段比的 wire 余额字段（`displayName` 是按网络派生的展示名，不在 wire 上）。 */
const BALANCE_WIRE_KEYS = [
  "coin",
  "token",
  "total",
  "hold",
  "spotHold",
  "entryNtl",
  "supplied",
  "borrowed",
  "availableAfterMaintenance",
] as const satisfies ReadonlyArray<keyof SpotBalanceFields>;

// 🔒 完备性：`SpotBalanceFields` 新增 wire 字段而这里漏比，会把变了的帧当成同帧沿用——编译期拦下。
type UncomparedBalanceKey = Exclude<
  keyof SpotBalanceFields,
  (typeof BALANCE_WIRE_KEYS)[number] | "displayName"
>;
const BALANCE_KEYS_COMPLETE: [UncomparedBalanceKey] extends [never] ? true : never = true;
void BALANCE_KEYS_COMPLETE;

function sameBalanceFields(left: SpotBalanceFields, right: SpotBalanceFields): boolean {
  return BALANCE_WIRE_KEYS.every((key) => left[key] === right[key]);
}

/** 两份全量快照逐字相同（余额逐行按序、PM 风险字段）。 */
function sameSnapshot(left: SpotAccountStateFields, right: SpotAccountStateFields): boolean {
  return (
    left.portfolioMarginRatio === right.portfolioMarginRatio &&
    left.balances.length === right.balances.length &&
    left.balances.every((balance, index) => sameBalanceFields(balance, right.balances[index]!)) &&
    left.tokenToPortfolioBorrowRatio.length === right.tokenToPortfolioBorrowRatio.length &&
    left.tokenToPortfolioBorrowRatio.every(([token, ratio], index) => {
      const other = right.tokenToPortfolioBorrowRatio[index]!;
      return token === other[0] && ratio === other[1];
    })
  );
}

export type SpotAccountFeedState = SpotAccountPayload & AccountFeedStatus;

export interface SpotAccountFeedDeps {
  /** WS `spotState` 订阅；`onError` 必收——订阅被上游拒收不能静默（SIGLA-702）。 */
  readonly subscribe: (
    address: Address,
    cb: (fields: SpotAccountStateFields) => void,
    onError: (error: unknown) => void,
  ) => Unsubscribe;
  /**
   * `spotState` 这条 WS channel 的新鲜度（transport 按 key 计时：~5s 周期 ⇒ 12s 未到帧即 stale，
   * ADR-0324）。不靠「订阅没报错」当活着的证据——连接僵死是不报错的。
   */
  readonly freshness: (address: Address) => FreshnessSource;
  /** HTTP 兜底快照读。 */
  readonly load: (address: Address) => Promise<SpotAccountStateFields>;
  /** 余额行 Spot Token Display Name 按网络派生（ADR-0167）。 */
  readonly network: Network;
}

export class SpotAccountFeed {
  private readonly feed: AccountFeed<SpotAccountFeedState>;

  constructor(deps: SpotAccountFeedDeps) {
    this.feed = defineAccountFeed<SpotAccountStateFields, SpotAccountPayload>({
      initial: () => ({ account: undefined, snapshot: undefined }),
      subscribe: deps.subscribe,
      freshness: deps.freshness,
      // 一帧（WS 或 HTTP 快照）合进载荷：全量快照，解码一次、整份替换。与上一帧逐字相同则沿用
      // 上一帧的读模型（身份不变，SIGLA-1075）。
      // WS `spotState` 静置时也按 ~5s 推全量快照，每帧新造一份会让所有余额订阅方跟着空转重渲。
      reduce: (prev, fields) =>
        prev.snapshot !== undefined && sameSnapshot(prev.snapshot, fields)
          ? prev
          : { account: new SpotAccountState(fields, deps.network), snapshot: fields },
      fallback: {
        load: deps.load,
        pollMs: FALLBACK_POLL_MS,
      },
      // 订阅被上游拒收时 transport 先把该 key 置 stale / lost，原语据此退回 HTTP 兜底；这里只负责不静默，否则「实时推送已死」
      // 可以活很久（SIGLA-702）。诊断日志走英文（面向控制台、不进 i18n）。
      onStreamError: (error) => {
        console.warn("[spot] spotState subscription failed; falling back to HTTP polling", error);
      },
    });
  }

  /** 取（惰性建）该地址的展示视图；幂等，render 期可安全调用。 */
  storeFor(address: Address): FeedView<SpotAccountFeedState> {
    return this.feed.storeFor(address);
  }

  /** 接收层即时状态，不受展示合帧影响（业务持有者读它）。 */
  receivedFor(address: Address): StoreApi<SpotAccountFeedState> {
    return this.feed.receivedFor(address);
  }

  /** 声明使用：首个 retain 接线 WS + HTTP 兜底，返回幂等 release。 */
  retain(address: Address, options: { readonly display?: boolean } = {}): Unsubscribe {
    return this.feed.retain(address, options);
  }

  /** 写后回读；WS 在推帧的地址原地跳过（WS 帧即最新快照，HTTP 回读可能倒退）。 */
  async refresh(address: Address): Promise<void> {
    await this.feed.refresh(address);
  }

  /** 回读当前在订的全部地址。写动作发生在拿不到地址的地方时用它。 */
  async refreshAll(): Promise<void> {
    await this.feed.refreshAll();
  }
}
