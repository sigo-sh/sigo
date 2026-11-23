/**
 * useTradeCapacityPrefetch —— 打开「需要权威 `(user, coin)` 交易模式」的面**之前**，先把
 * `activeAssetData` 的首帧取到手。
 *
 * 为什么要有这个门：杠杆 / 保证金模式编辑器只认 `activeAssetData.leverage` 这一个权威源
 * （`tradingModePolicy`），权威缺席时既不能写（内核直接判 rejected，壳会印出谎报的失败）也不能
 * 拿占位值种 pending（会预置一个用户从没选过的杠杆）。以往这道等待发生在面**已经弹出之后**，
 * 表现为弹窗里先转一会圈；改由触发点在弹出前等，就把等待挪到了用户还没看到面的时候。
 *
 * 语义三分，调用方不必自己判：
 * - 订阅已经热（下单票据 / 持仓列表早就 retain 过）→ **同步 resolve**，零延迟
 * - 订阅是冷的 → 自己 retain 并等首帧，**最多等 `timeoutMs`**
 * - 没有可取的东西（未登录 / coin 未就位）→ 立即 resolve，由面自己去渲染未就绪态
 *
 * 🔴 永远会 resolve，不会 reject、不会吊死：超时即放行，面还有自己的未就绪态兜底。等待期结束后
 * 订阅多挂 {@link HANDOVER_GRACE_MS} 才释放——`tradeCapacity` 是账户维度 feed（`graceMs` 为 0，
 * refs 归零即 teardown + 擦 state），若在接手的面挂载前就释放，刚取到的帧会被当场擦掉。
 */
import { useCallback } from "react";

import type { Address } from "@sigla/shared-kernel";

import { tradeCapacityKey } from "../../../infrastructure/realtime/tradeCapacityFeed";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

/** 交接宽限：等待结束后仍替调用方挂着订阅的时长，够接手的面挂载并自己 retain 上来。 */
const HANDOVER_GRACE_MS = 5_000;

/** 冷订阅的默认等待上限。超过就放行，宁可让面渲染未就绪态，也不让点击看起来没反应。 */
const DEFAULT_TIMEOUT_MS = 800;

export function useTradeCapacityPrefetch(): (
  addr: Address | undefined,
  coin: string | undefined,
  timeoutMs?: number,
) => Promise<void> {
  const feed = usePerpsRuntime().tradeCapacity;
  return useCallback(
    (addr, coin, timeoutMs = DEFAULT_TIMEOUT_MS) => {
      const key = tradeCapacityKey(addr, coin);
      // "" 惰性 entry：未登录 / coin 未就位，没有可预取的东西（同 useTradeCapacity 的守卫）。
      if (key === "") return Promise.resolve();
      // 读已收帧（`received`）而非展示层 store：租约与本预取都以 display:false 持有，帧只落 `received`，
      // 展示层 store 要等有 display 消费者才灌——查它会把早已在手的帧误判为冷、白等满超时。
      const store = feed.receivedFor(key);
      if (store.getState().capacity !== undefined) return Promise.resolve();

      // display: false —— 预取只要数据，不参与展示层的合帧节流（同 useOrderTicket 的 retain）。
      const release = feed.retain(key, { display: false });
      return new Promise<void>((resolve) => {
        let settled = false;
        const cleanups: Array<() => void> = [];
        const finish = () => {
          if (settled) return;
          settled = true;
          cleanups.forEach((cleanup) => cleanup());
          setTimeout(release, HANDOVER_GRACE_MS);
          resolve();
        };
        const timer = setTimeout(finish, timeoutMs);
        cleanups.push(() => clearTimeout(timer));
        cleanups.push(
          store.subscribe((state) => {
            if (state.capacity !== undefined) finish();
          }),
        );
        // 订阅接线的空档里首帧可能已经落地，回读一次补上。
        if (store.getState().capacity !== undefined) finish();
      });
    },
    [feed],
  );
}
