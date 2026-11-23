/**
 * useTradingModeWrites —— **未确认的 Trading Mode 写**，按 `(user, coin)` 共享（SIGLA-498）。
 *
 * 为什么不留在 `useUpdateLeverage` 的组件 state 里：HL `updateLeverage` 一个 action 同写
 * `isCross` + `leverage`，而 UI 上是**两个入口**（改杠杆 / 切保证金模式），各自挂一个
 * `useUpdateLeverage` 实例。若把「有一次写没拿到确定 ack」记在实例里：
 *   - 改杠杆那边被挡住，切保证金模式那边照样能发——而它发的 payload 会拿**尚未刷新的**权威
 *     杠杆去覆盖那次可能已经生效的改动（把 10x 悄悄写回 20x）；
 *   - web 的两个弹窗跨切币不卸载，实例 state 会把 ETH 的未确认写带到 BTC 上去误挡 / 误放行。
 * 所以这条不变量的粒度就是 `(user, coin)`，与 `activeAssetData` 权威投影同键。
 *
 * 会话级、不持久化：重开 App 后 HL 权威态本来就会重新回读，留着旧的未确认写只会误挡。
 */
import { create } from "zustand";

import type { Address, Unsubscribe } from "@sigla/shared-kernel";

import type { TradingModeSelection } from "../../application/margin/tradingModePolicy";
import {
  isTradingModeSettled,
  type TradingModeUpdateCommand,
} from "../../application/margin/tradingModeUpdate";
import type { TradeCapacityState } from "../../infrastructure/realtime/tradeCapacityFeed";

/**
 * 权威投影的 reconcile 窗口。窗口内不许重发同一个 exchange action；窗口过完权威态仍没动，
 * 就以「HL 没收到」结案并放行重试——`activeAssetData` 是 WS 推送，30s 没动足以判定。
 * （AC 的「直到确认目标已生效**或可以安全地重新提交**」正是这两条出口。）
 */
export const TRADING_MODE_RECONCILE_TIMEOUT_MS = 30_000;

export interface UnconfirmedTradingModeWrite {
  /** 本次意图想写成的 Trading Mode；reconcile 就是拿它跟权威投影比。 */
  readonly target: TradingModeSelection;
}

interface TradingModeWritesStore {
  readonly byKey: Readonly<Record<string, UnconfirmedTradingModeWrite>>;
  readonly markUnconfirmed: (key: string, write: UnconfirmedTradingModeWrite) => void;
  readonly clearUnconfirmed: (key: string) => void;
}

/** `(user, coin)` 复合键；未登录也给键，coin 仍要隔离。 */
export function tradingModeWriteKey(user: Address | undefined, coin: string): string {
  return `${user ?? "anonymous"}|${coin}`;
}

export const useTradingModeWrites = create<TradingModeWritesStore>()((set) => ({
  byKey: {},
  markUnconfirmed: (key, write) => {
    set((s) => ({ byKey: { ...s.byKey, [key]: write } }));
  },
  clearUnconfirmed: (key) => {
    set((s) => {
      if (s.byKey[key] === undefined) return s;
      const { [key]: _removed, ...rest } = s.byKey;
      return { byKey: rest };
    });
  },
}));

/**
 * 同一 `(user, coin)` 的在飞写（连同它的命令）。**非响应式**（渲染不读它），只用来去重：
 * `isPending` 是渲染期快照，同一帧的第二次点击、以及另一个入口的并发点击都看不到它。
 * 去重只认同一命令（同维度同目标值）——别的命令不能拿它的回执，见 `useUpdateLeverage`。
 */
export interface InFlightTradingModeWrite {
  readonly command: TradingModeUpdateCommand;
  readonly submission: Promise<unknown>;
}

const inFlightByKey = new Map<string, InFlightTradingModeWrite>();

export function inFlightTradingModeWrite(key: string): InFlightTradingModeWrite | undefined {
  return inFlightByKey.get(key);
}

/** 登记在飞写；promise 落地后自动摘除（无论成败——终态分类由调用方做）。 */
export function trackTradingModeWrite<T>(
  key: string,
  command: TradingModeUpdateCommand,
  submission: Promise<T>,
): Promise<T> {
  const entry = { command, submission };
  inFlightByKey.set(key, entry);
  return submission.finally(() => {
    if (inFlightByKey.get(key) === entry) inFlightByKey.delete(key);
  });
}

export interface TradeCapacityWatch {
  readonly retain: (key: string) => Unsubscribe;
  readonly storeFor: (key: string) => {
    readonly getState: () => TradeCapacityState;
    readonly subscribe: (listener: (state: TradeCapacityState) => void) => Unsubscribe;
  };
}

/**
 * 盯住 `(user, coin)` 的权威投影，直到它收敛到 target（或窗口耗尽）为止，然后解除封锁。
 *
 * 自己 `retain` 那条 feed：sheet 可能在等待期间被关掉，不能靠调用方的订阅续命。
 * 清除动作发生在订阅回调 / 定时器里（不是渲染期），故不需要 effect 同步 state。
 */
export function reconcileTradingModeWrite(input: {
  readonly feed: TradeCapacityWatch;
  readonly capacityKey: string;
  readonly writeKey: string;
  readonly target: TradingModeSelection;
  readonly timeoutMs?: number;
}): void {
  const { feed, capacityKey, writeKey, target } = input;
  const clear = useTradingModeWrites.getState().clearUnconfirmed;
  // 惰性 entry（未登录 / coin 缺席）永远等不到权威帧——直接按超时口径放行。
  if (capacityKey === "") {
    setTimeout(() => clear(writeKey), input.timeoutMs ?? TRADING_MODE_RECONCILE_TIMEOUT_MS);
    return;
  }

  const release = feed.retain(capacityKey);
  const store = feed.storeFor(capacityKey);
  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    unsubscribe();
    release();
    clear(writeKey);
  };
  const timer = setTimeout(finish, input.timeoutMs ?? TRADING_MODE_RECONCILE_TIMEOUT_MS);
  const unsubscribe = store.subscribe((state) => {
    if (isTradingModeSettled(target, state.capacity?.tradingMode)) finish();
  });
  // 订阅只报后续变化：可能在登记完成前就已经收敛。
  if (isTradingModeSettled(target, store.getState().capacity?.tradingMode)) finish();
}
