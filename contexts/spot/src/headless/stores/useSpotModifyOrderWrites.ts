/**
 * useSpotModifyOrderWrites —— **未确认的 spot 改单写**，按 `oid` 共享（SIGLA-1238，
 * 镜像 perps `useModifyOrderWrites` / SIGLA-514）。
 *
 * 为什么不留在表格的组件 state 里：inline 编辑器随手就卸载，而「这一笔到底写进去没有」的封锁
 * 必须活到权威挂单收敛为止。会话级、不持久化：重开 App 权威挂单本来就会重新回读。
 */
import { create } from "zustand";

import type { Address } from "@sigla/shared-kernel";

import type { SpotModifyOrder } from "../../application/order/modify/prepareSpotOpenOrderModify";
import {
  isSpotModifyOrderSettled,
  type SpotModifyOrderOutcome,
} from "../../application/order/modify/spotModifyOrderOutcome";
import { createSpotOpenOrdersSource } from "../hooks/order/spotOpenOrdersSubscription";
import type { SpotRuntime } from "../providers/spotRuntime";

/** reconcile 窗口：窗口内不许对同一 oid 重发；过完权威挂单仍没动，以「HL 没收到」结案并放行重试。 */
export const SPOT_MODIFY_ORDER_RECONCILE_TIMEOUT_MS = 30_000;

export interface UnconfirmedSpotModifyOrderWrite {
  readonly message: string;
}

interface SpotModifyOrderWritesStore {
  readonly byOid: Readonly<Record<number, UnconfirmedSpotModifyOrderWrite>>;
  readonly markUnconfirmed: (oid: number, write: UnconfirmedSpotModifyOrderWrite) => void;
  readonly clearUnconfirmed: (oid: number) => void;
}

export const useSpotModifyOrderWrites = create<SpotModifyOrderWritesStore>()((set) => ({
  byOid: {},
  markUnconfirmed: (oid, write) => {
    set((s) => ({ byOid: { ...s.byOid, [oid]: write } }));
  },
  clearUnconfirmed: (oid) => {
    set((s) => {
      if (s.byOid[oid] === undefined) return s;
      const { [oid]: _removed, ...rest } = s.byOid;
      return { byOid: rest };
    });
  },
}));

/** 在飞写去重键 = oid + 完整 order body：同一份草稿的第二下才算重复，换了价 / 量各发各的。 */
function inFlightKey(oid: number, order: SpotModifyOrder): string {
  return `${String(oid)}|${JSON.stringify(order)}`;
}

/** 在飞写表（非响应式，只用来去重同一帧的第二次点击）。 */
const inFlightByKey = new Map<string, Promise<SpotModifyOrderOutcome>>();

export function inFlightSpotModifyOrderWrite(
  oid: number,
  order: SpotModifyOrder,
): Promise<SpotModifyOrderOutcome> | undefined {
  return inFlightByKey.get(inFlightKey(oid, order));
}

/** 登记在飞写；promise 落地后自动摘除（终态分类由调用方做）。 */
export function trackSpotModifyOrderWrite(
  oid: number,
  order: SpotModifyOrder,
  submission: Promise<SpotModifyOrderOutcome>,
): Promise<SpotModifyOrderOutcome> {
  const key = inFlightKey(oid, order);
  inFlightByKey.set(key, submission);
  return submission.finally(() => {
    if (inFlightByKey.get(key) === submission) inFlightByKey.delete(key);
  });
}

/**
 * 盯住权威挂单投影，直到原 oid 消失（= 那次 modify 确实落地）或窗口耗尽为止，然后解除封锁。
 *
 * 清除发生在订阅回调 / 定时器里（不是渲染期）。权威快照为空不算收敛：modify 落地后新单必在列表里，
 * 空列表更可能是快照还没到，那种情况留给超时出口。
 */
export function reconcileSpotModifyOrderWrite(input: {
  readonly runtime: SpotRuntime;
  /** 写这一笔的读账户身份；权威挂单按它分片。 */
  readonly addr: Address;
  readonly oid: number;
  readonly timeoutMs?: number;
}): void {
  const { runtime, addr, oid } = input;
  const clear = useSpotModifyOrderWrites.getState().clearUnconfirmed;
  const source = createSpotOpenOrdersSource(runtime, addr);
  const settled = (): boolean => {
    const orders = source.getSnapshot();
    return (
      orders.length > 0 &&
      isSpotModifyOrderSettled(
        oid,
        orders.map((order) => order.oid),
      )
    );
  };

  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    unsubscribe();
    clear(oid);
  };
  const timer = setTimeout(finish, input.timeoutMs ?? SPOT_MODIFY_ORDER_RECONCILE_TIMEOUT_MS);
  const unsubscribe = source.subscribe(() => {
    if (settled()) finish();
  });
  // 订阅只报后续变化：登记完成前可能就已经收敛。
  if (settled()) finish();
}
