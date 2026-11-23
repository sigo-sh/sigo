import type { MarketDataDemand } from "./marketDataDemand";

/** 命令运行时（下单票据等）的输入源：`retain` 持有订阅，`watch` 监听已收到的输入变化。 */
export interface InputDemandSource {
  readonly retain?: (() => () => void) | undefined;
  readonly watch?: ((listener: () => void) => () => void) | undefined;
}

export interface InputDemand {
  /** 按需求接线：`data` 决定是否持有订阅，`display` 决定是否监听变化去刷新展示。 */
  apply(demand: MarketDataDemand): void;
  /** 实例失效：全部释放。 */
  stop(): void;
}

/**
 * 把「持有订阅」与「监听刷新」拆成两根独立的轴（ADR-0115 / ADR-0130）。
 *
 * sheet 遮挡 = `{ display: false, data: true }`：只停监听，订阅与已收到的数据原样保留——
 * 关掉 sheet 或在 sheet 里要用这份数据时立即可用，不白等一轮重订阅。只有失焦 / 后台
 * （`data: false`）才真正释放。
 *
 * 释放推迟到本任务末：同一次 commit 内重建的新实例会先 retain 同一个公共键，
 * 引用计数不归零，不会出现退订再重订的空窗。
 */
export function createInputDemand(source: InputDemandSource, listener: () => void): InputDemand {
  let release: (() => void) | undefined;
  let unwatch: (() => void) | undefined;

  const hold = (held: boolean) => {
    if (held && !release) {
      release = source.retain?.() ?? noop;
    } else if (!held && release) {
      const current = release;
      release = undefined;
      queueMicrotask(current);
    }
  };

  const listen = (listening: boolean) => {
    if (listening && !unwatch) {
      unwatch = source.watch?.(listener) ?? noop;
    } else if (!listening && unwatch) {
      unwatch();
      unwatch = undefined;
    }
  };

  return {
    apply(demand) {
      hold(demand.data);
      listen(demand.display);
    },
    stop() {
      listen(false);
      hold(false);
    },
  };
}

const noop = (): void => undefined;
