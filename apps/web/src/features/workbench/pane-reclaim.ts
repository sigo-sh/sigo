// ⌘⇧T「接回来」：被别处接管、正显示接管提示的终端在这里登记接回动作。快捷键只有一个处理器（main.tsx），
// 按下时先接回焦点窗格，焦点窗格没被接管时接回最早登记的那个。React-free，组件经 effect 登记和注销。

interface ReclaimTarget {
  readonly reclaim: () => void;
  readonly focused: boolean;
}

const targets = new Map<symbol, ReclaimTarget>();

/** 登记一个可接回的终端；返回注销函数。 */
export function registerReclaim(target: ReclaimTarget): () => void {
  const key = Symbol("reclaim");
  targets.set(key, target);
  return () => {
    targets.delete(key);
  };
}

/** 快捷键处理器：有可接回的终端时接回一个并返回 true。 */
export function reclaimTakenTerminal(): boolean {
  const all = [...targets.values()];
  const target = all.find(({ focused }) => focused) ?? all[0];
  target?.reclaim();
  return Boolean(target);
}
