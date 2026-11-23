// 首屏交互之后再挂载（SIG-155，ADR-0331 §6）：只服务「后台对账 / 补传 / 常驻订阅」的根部运行件不必挡首帧。
// 「首屏画好」= 启动幕布收起（`launchCurtain.revealApp`，ADR-0240）；RN 0.88 已无 `InteractionManager`，
// 幕布信号就是壳里现成的首屏就绪点。自带兜底计时器：落点屏迟迟不报就绪也照挂，永不卡死。
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { isAppRevealed, subscribeAppRevealed } from "../launch-curtain/launchCurtain";
import { markStartup } from "./startupTrace";

/** 兜底上限：略长于幕布自己的 5 s 超时（`LAUNCH_CURTAIN_TIMEOUT_MS`），正常路径用不到。 */
export const DEFERRED_MOUNT_FALLBACK_MS = 6_000;

export function DeferredMount({ children }: { readonly children: ReactNode }) {
  const revealed = useSyncExternalStore(subscribeAppRevealed, isAppRevealed, isAppRevealed);
  const [timedOut, setTimedOut] = useState(false);
  const mounted = revealed || timedOut;

  // 同步外部系统（计时器）：幕布信号没来时的兜底。
  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), DEFERRED_MOUNT_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (mounted) markStartup("deferredRuntimeMounted");
  }, [mounted]);

  return mounted ? children : null;
}
