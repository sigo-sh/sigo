/**
 * 在途写动作计数（ADR-0173 决策 5 的切换前置闸输入）。React-free。
 *
 * 一次交易写意图从「门放行」到「结局落定」之间算在途：壳的写意图门把 `captureReadiness` 租约接到
 * `begin()` 上，`createTradingWriteAction` 在首个 await 前取租约、finally 里释放——所以只要写动作经
 * 成品写动作发出（ADR-0108 的唯一写路径），这里就数得到，不靠各 context 自报。
 *
 * 账户切换命令据此拒绝切换：在途写动作的结果（成交 toast / 拒单原因 / 回读）属于旧账户，切走后
 * 落到新账户界面就是张冠李戴。
 */
export interface InFlightWrites {
  /** 登记一次在途写动作；返回的释放函数幂等（重复调用只扣一次）。 */
  readonly begin: () => () => void;
  readonly count: () => number;
  /** 计数变化时通知（0 ⇄ 非 0 之外的变化也通知，订阅方自取快照）。 */
  readonly subscribe: (listener: () => void) => () => void;
}

export function createInFlightWrites(): InFlightWrites {
  let count = 0;
  const listeners = new Set<() => void>();

  function emit(): void {
    for (const listener of listeners) listener();
  }

  return {
    begin() {
      count += 1;
      emit();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        count -= 1;
        emit();
      };
    },
    count: () => count,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
