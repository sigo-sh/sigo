// 启动幕布（ADR-0240）：原生启动屏留到首屏真正画好再收，盖住 Redirect 转场、读本机快照、列表首次量高这几段。
// 只负责「什么时候收」：谁算画好了由落点屏决定（Bot tab）。落点不是 Bot（深链到别的屏）或首屏迟迟没好，靠超时兜底，绝不能卡住。
import { hideAsync, preventAutoHideAsync } from "expo-splash-screen";

import { flushStartupTrace, markStartup } from "../startup/startupTrace";

/** 兜底上限：实测列表约 2.7 秒才画好（模拟器 + 生产 JS），上限要明显长于它，否则总是超时收、露出首帧跳变。 */
export const LAUNCH_CURTAIN_TIMEOUT_MS = 5_000;

let revealed = false;
const revealListeners = new Set<() => void>();

/** 幕布已收（首屏画好或超时兜底）——供「首屏之后再挂载」的件订阅，见 `startup/DeferredMount`。 */
export function subscribeAppRevealed(listener: () => void): () => void {
  revealListeners.add(listener);
  return () => revealListeners.delete(listener);
}

export function isAppRevealed(): boolean {
  return revealed;
}

export function revealApp(): void {
  if (revealed) return;
  revealed = true;
  markStartup("curtainRevealed");
  flushStartupTrace();
  revealListeners.forEach((listener) => listener());
  hideAsync().catch((error: unknown) => {
    console.warn("[Launch] Couldn’t hide splash screen", error);
  });
}

/** FlashList `onLoad` 之后行高还会再校正 1~2 帧（录像实测），等过去再收，掀开时已是稳定布局。 */
export function revealAppAfterSettle(): void {
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(revealApp)));
}

/** 模块求值期调（`bootstrap.ts`）：必须赶在首次渲染前，否则启动屏已被自动收走。 */
export function holdLaunchCurtain(): void {
  preventAutoHideAsync().catch((error: unknown) => {
    console.warn("[Launch] Couldn’t hold splash screen", error);
  });
  setTimeout(revealApp, LAUNCH_CURTAIN_TIMEOUT_MS);
}
