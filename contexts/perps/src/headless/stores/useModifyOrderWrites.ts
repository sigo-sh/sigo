/**
 * useModifyOrderWrites —— **未确认的改单写**，按 `oid` 共享（SIGLA-514，镜像 SIGLA-498 的
 * {@link ../stores/useTradingModeWrites}）。
 *
 * 为什么不留在编辑面的组件 state 里：改单面是命令式 bottom sheet / inline 编辑器，用户随手
 * 一划就卸载；而「这一笔到底写进去没有」的封锁必须活到权威投影收敛为止。挂在 oid 上还顺带
 * 覆盖了「同一笔挂单被两个入口（表内铅笔 / 图表拖线）先后碰到」的情形。
 *
 * 会话级、不持久化：重开 App 时权威挂单本来就会重新回读，留着旧的未确认写只会误挡。
 */
import { create } from "zustand";

import type { AccountFeed, Address } from "@sigla/shared-kernel";

import type { ModifyOrder } from "../../application/order/modify/modifyOrderBody";
import {
  isModifyOrderSettled,
  type ModifyOrderOutcome,
} from "../../application/order/modify/modifyOrderOutcome";
import type { OpenOrdersFeedState } from "../../infrastructure/account/perpsAccountFeeds";

/**
 * 权威投影的 reconcile 窗口。窗口内不许对同一 oid 重发 `modify`；窗口过完权威挂单仍没动，
 * 就以「HL 没收到」结案并放行重试。挂单是 WS 推送 + 失效重取，30s 没动足以判定。
 */
export const MODIFY_ORDER_RECONCILE_TIMEOUT_MS = 30_000;

export interface UnconfirmedModifyOrderWrite {
  readonly message: string;
}

interface ModifyOrderWritesStore {
  readonly byOid: Readonly<Record<number, UnconfirmedModifyOrderWrite>>;
  readonly markUnconfirmed: (oid: number, write: UnconfirmedModifyOrderWrite) => void;
  readonly clearUnconfirmed: (oid: number) => void;
}

export const useModifyOrderWrites = create<ModifyOrderWritesStore>()((set) => ({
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

/**
 * 在飞写的去重键 = **oid + 完整 order body**，不是裸 oid。
 *
 * 裸 oid 会把「同一笔挂单、两份不同草稿」也合并掉：表内铅笔改价还在飞时，图表拖线把同一单
 * 拖到另一个价位并松手 —— 拖线那一路会拿到表格那一路的 promise，于是 accepted 时图表报「已改到
 * 拖动价」，而真正挂着的是表格填的价（拖线的 body 根本没发出去）。合并只在**同一份 body** 上
 * 才是对的（那就是同一帧的第二次点击）；body 不同就该各发各的，与本次改动前一致。
 */
function inFlightKey(oid: number, order: ModifyOrder): string {
  return `${String(oid)}|${JSON.stringify(order)}`;
}

/**
 * 在飞写表。**非响应式**（渲染不读它），只用来去重：`isPending` 是渲染期快照，同一帧的第二次
 * 点击看不到它；两个入口各持一个 `useModifyOrderMutation` 实例，`isPending` 更是互相看不见。
 */
const inFlightByKey = new Map<string, Promise<ModifyOrderOutcome>>();

export function inFlightModifyOrderWrite(
  oid: number,
  order: ModifyOrder,
): Promise<ModifyOrderOutcome> | undefined {
  return inFlightByKey.get(inFlightKey(oid, order));
}

/** 登记在飞写；promise 落地后自动摘除（终态分类由调用方做）。 */
export function trackModifyOrderWrite(
  oid: number,
  order: ModifyOrder,
  submission: Promise<ModifyOrderOutcome>,
): Promise<ModifyOrderOutcome> {
  const key = inFlightKey(oid, order);
  inFlightByKey.set(key, submission);
  return submission.finally(() => {
    if (inFlightByKey.get(key) === submission) inFlightByKey.delete(key);
  });
}

/**
 * 盯住权威挂单投影，直到原 oid 消失（= 那次 modify 确实落地）或窗口耗尽为止，然后解除封锁。
 *
 * ⚠️ 必须按**写这一笔的读账户**取挂单：feed 按地址分 entry，vault 详情页、Portfolio 的跨账户活动
 * 各占一个；读到别人的挂单，那里当然没有本单的 oid，「收敛」会在登记的同一 tick 里就成立，未确认锁
 * 形同虚设。读接收层（不受展示合帧影响）；清除发生在 store 订阅回调 / 定时器里，不在渲染期。
 * 权威快照一条都还没到时不算收敛——没有数据不等于订单没了，那种情况留给超时出口。
 */
export function reconcileModifyOrderWrite(input: {
  readonly openOrders: AccountFeed<OpenOrdersFeedState>;
  /** 写这一笔的读账户身份；缺了就没有可盯的挂单，只能等超时出口。 */
  readonly addr: Address | undefined;
  readonly oid: number;
  readonly timeoutMs?: number;
}): void {
  const { openOrders, addr, oid } = input;
  const clear = useModifyOrderWrites.getState().clearUnconfirmed;
  const received = addr ? openOrders.receivedFor(addr) : undefined;
  const settled = (): boolean => {
    const orders = received?.getState().data;
    return (
      orders !== undefined &&
      isModifyOrderSettled(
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
  const timer = setTimeout(finish, input.timeoutMs ?? MODIFY_ORDER_RECONCILE_TIMEOUT_MS);
  const unsubscribe =
    received?.subscribe(() => {
      if (settled()) finish();
    }) ?? (() => undefined);
  // 订阅只报后续变化：登记完成前可能就已经收敛。
  if (settled()) finish();
}
