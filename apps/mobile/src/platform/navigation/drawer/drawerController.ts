// 全局抽屉的对外接口（ADR-0286，SIGLA-2351）：只有 `openDrawer()` / `closeDrawer()` / `closeDrawerAfterPush()` /
// `useIsDrawerOpen()`。
// 视觉全由宿主（`screens/navigation/drawer/GlobalDrawer`）里一个 shared value `progress` 驱动；本模块不碰动画，
// 只把调用转给挂载中的宿主，并发布「判出的目标」——松手判出目标就切，不等动画落定（ADR-0286 §6 第 6 条）。
//
// 用模块级单例而不用 React context：头像触发件挂在原生导航栏的 header 树里，深链 / 通知切 tab 的关闭发生在
// 导航层回调里，两处都不在同一棵 provider 子树下更顺手；抽屉全 App 只有一个宿主。
import { useSyncExternalStore } from "react";

interface DrawerDriver {
  readonly open: () => void;
  readonly close: () => void;
  /** push 转场结束后在背后瞬时归位：主页面不演收回（归位过程被新页盖住）。 */
  readonly closeAfterPush: () => void;
}

let driver: DrawerDriver | null = null;
let open = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readOpen(): boolean {
  return open;
}

/** 打开抽屉（头像点按）。宿主未挂载时无事发生。 */
export function openDrawer(): void {
  driver?.open();
}

/** 关闭抽屉（回前台 / 程序化切 tab）。已关时由宿主判空，无事发生。 */
export function closeDrawer(): void {
  driver?.close();
}

/**
 * 条目推页后收抽屉（ADR-0286 §6 第 5 条）：**不演收回**——push 立刻把新页盖上来，宿主等转场结束、
 * 屏幕已被盖住之后才在背后瞬时归位。若在推页同一拍归位，转场第一帧就会看到主页面从展开态跳回正常态。
 */
export function closeDrawerAfterPush(): void {
  driver?.closeAfterPush();
}

/** 抽屉当前判定的开合（目标态，不是动画落定态）。 */
export function useIsDrawerOpen(): boolean {
  return useSyncExternalStore(subscribe, readOpen, readOpen);
}

/** 宿主专用：登记驱动，返回注销函数（宿主每次渲染重登记，注销不改开合态）。 */
export function bindDrawerDriver(next: DrawerDriver): () => void {
  driver = next;
  return () => {
    if (driver === next) driver = null;
  };
}

/** 宿主专用：判出目标时发布开合。 */
export function publishDrawerOpen(next: boolean): void {
  if (open === next) return;
  open = next;
  for (const listener of listeners) listener();
}
