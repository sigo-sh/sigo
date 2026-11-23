/**
 * feedView —— feed 对外的展示视图：展示层合帧 store 与接收层即时 store 的单一读口。
 *
 * 两层分开是为了「展示需求归零只停刷新、不撤订阅」（ADR-0115）。但只由 `display:false` 业务持有者
 * （下单票据 / 租约 / Chase）撑着的 entry，帧只进接收层，展示层停在旧值或 initial——新挂载的展示方
 * 首帧若读展示层，就会先渲一帧空 / 旧值，要等它自己的 retain 生效后下一 rAF 才换上真值（杠杆
 * sheet 因此骨架闪一下、动态高二次 snap）。视图据此分流：
 * - 有展示消费者：读展示层（合帧节流照旧）；
 * - 没有：读接收层（此时没有要节流的渲染方，读到的就是最新值）。
 * 换源那一刻由 feed 在展示需求 0→1 时**同步**对齐两层，前后是同一份快照，不闪。
 *
 * 回落只在接收层**真被写过**时发生：`CoinFeed` 的 `open` 可以只写展示层（prediction 的几条 feed
 * 就是），那种 feed 的接收层恒为 initial，回落过去会在宽限期里把画面读空。
 *
 * 通知只挂展示层：没有展示消费者时本就没有该被推着重渲的订阅方（被遮挡的展示方各自冻结画面）。
 */
import type { StoreApi } from "zustand/vanilla";

/** 只读 store 形态，`useStore` / `useDisplayStore` 直接可用。 */
export type FeedView<S> = Pick<StoreApi<S>, "getState" | "getInitialState" | "subscribe">;

export interface FeedViewPair<S> {
  readonly view: FeedView<S>;
  /** 展示需求 0→1 时由 feed 调：把接收层同步抄进展示层（接收层没写过就不动，免得擦掉展示层）。 */
  readonly alignDisplayed: () => void;
}

export function createFeedView<S>(
  displayed: StoreApi<S>,
  received: StoreApi<S>,
  hasDisplay: () => boolean,
): FeedViewPair<S> {
  let receivedWritten = false;
  received.subscribe(() => {
    receivedWritten = true;
  });
  return {
    view: {
      getState: () => (receivedWritten && !hasDisplay() ? received : displayed).getState(),
      getInitialState: () => displayed.getInitialState(),
      subscribe: (listener) => displayed.subscribe(listener),
    },
    alignDisplayed: () => {
      if (receivedWritten) displayed.setState(received.getState(), true);
    },
  };
}
