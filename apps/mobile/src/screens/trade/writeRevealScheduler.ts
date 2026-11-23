// 交易写结果的呈现调度器（ADR-0204 决策 4，承 SIGLA-623 / SIGLA-641）——「什么时候露面」的唯一持有者。
//
// 规则只有一条：有 sheet 遮着就等它真正退出（宿主 idle 信号），否则下一个 microtask 发布。toast /
// 表单内结果行与触觉作为**同一个** reveal 闭包交进来，故不存在「toast 等了、触觉没等」的形态。
// React-free，便于单测；挂载生命周期由 `useWriteReceiptPresenter` 绑定（卸载即 `dispose`）。
//
// 区块根落点：order-form / spot / outcome / positions 四个面共用（`screens/trade/AGENTS.md` 判据 2）。

/** 宿主的 sheet 在场信号（生产 = `ui` 的 `isSheetOpen` / `subscribeSheetIdle`）。 */
export interface SheetPresence {
  readonly isSheetOpen: () => boolean;
  readonly subscribeSheetIdle: (listener: () => void) => () => void;
}

export interface WriteRevealOptions {
  /**
   * 面自己就是随这次结果关掉的 sheet（平仓 / 反手 sheet 受理即关）：结果属于本次动作而非「别人」，
   * 不随面卸载作废，照常等 idle 发布。缺省 false：面收起即作废，不把反馈延迟到别人头上。
   */
  readonly outlivesSurface?: boolean;
  /**
   * 结果就呈现在开着的那只 sheet 里（平仓 / 反手 sheet 被拒或结果不明时留面可改 / 核实）：那只 sheet
   * 是舞台不是遮挡，不等 idle，下一个 microtask 发布。
   */
  readonly revealsInOpenSheet?: boolean;
}

export interface WriteRevealScheduler {
  /** 排一次发布；尚未露面的上一次被顶掉（一次动作只震一次）。 */
  readonly schedule: (reveal: () => void, options?: WriteRevealOptions) => void;
  /** 面卸载：作废未露面且未声明 `outlivesSurface` 的那次。 */
  readonly dispose: () => void;
}

interface Pending {
  readonly cancel: () => void;
  readonly outlivesSurface: boolean;
}

export function createWriteRevealScheduler(sheets: SheetPresence): WriteRevealScheduler {
  let pending: Pending | null = null;

  const schedule = (reveal: () => void, options: WriteRevealOptions = {}): void => {
    pending?.cancel();
    let live = true;
    const fire = () => {
      if (!live) return;
      live = false;
      pending = null;
      unsubscribe?.();
      reveal();
    };
    const waitsForIdle = !options.revealsInOpenSheet && sheets.isSheetOpen();
    const unsubscribe = waitsForIdle ? sheets.subscribeSheetIdle(fire) : null;
    if (unsubscribe === null) queueMicrotask(fire);
    pending = {
      cancel: () => {
        live = false;
        unsubscribe?.();
      },
      outlivesSurface: options.outlivesSurface ?? false,
    };
  };

  return {
    schedule,
    dispose: () => {
      if (pending === null || pending.outlivesSurface) return;
      pending.cancel();
      pending = null;
    },
  };
}
