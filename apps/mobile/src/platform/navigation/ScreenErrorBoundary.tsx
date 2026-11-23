// tab 屏边界（SIGLA-713 三层之②）——与壳级失焦闸 `ScreenDemandBoundary` 同层，各 tab 屏包一层。
// 屏级降级不影响其余 4 个常驻屏（各屏是 Tabs 路由下的独立子树）。
//
// 落在 `platform/navigation/` 而非 `platform/errors/`：这一层的身份是「tab 屏专属边界」，与
// `ScreenDemandBoundary` 是同一批调用点、同一批消费方；回退 UI 视觉本体仍归 `platform/errors/`。
import type { ReactNode } from "react";

import { AppErrorBoundary } from "../errors/AppErrorBoundary";
import { ScreenErrorFallback } from "../errors/ScreenErrorFallback";

export function ScreenErrorBoundary({
  scope,
  children,
}: {
  readonly scope: string;
  readonly children: ReactNode;
}) {
  return (
    <AppErrorBoundary scope={`screen:${scope}`} Fallback={ScreenErrorFallback}>
      {children}
    </AppErrorBoundary>
  );
}
