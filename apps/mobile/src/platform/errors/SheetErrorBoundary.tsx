// sheet 宿主边界（SIGLA-713 三层之③）——body 渲染期抛异常时关 sheet 并提示，不炸宿主屏。
//
// 与根/屏两层不同：这层不展示「重试/回首页」式回退卡片——sheet 本身就是一次性命令式弹层，
// 「回退 UI」在这里就是「关掉它」，重开走用户原本的触发点即可。回退渲染只需在 dismiss 动画
// 播完前不留一个已经坏掉的子树，故 `Fallback` 渲染 `null`。
//
// `onCaught` 由 sheet 门（`ui/infra/sheet/Sheet.tsx`）注入（取消本 sheet），而非本文件 import `ui`——`Sheet` 本就
// 要渲染本组件，反向 import 回去会成环（`import-x/no-cycle`）。上报仍走本文件自己的默认 `onError`。
import type { ReactNode } from "react";

import { AppErrorBoundary, type ErrorFallbackProps } from "./AppErrorBoundary";
import { reportBoundaryError } from "./reportBoundaryError";

const logSheetBoundaryError = reportBoundaryError("sheet");

function SheetErrorFallback(_props: ErrorFallbackProps): ReactNode {
  return null;
}

export function SheetErrorBoundary({
  children,
  onCaught,
}: {
  readonly children: ReactNode;
  /** 关 sheet + 提示用户的具体动作，由宿主决定怎么关、提示什么文案。 */
  readonly onCaught: () => void;
}) {
  return (
    <AppErrorBoundary
      scope="sheet"
      Fallback={SheetErrorFallback}
      onError={(error, info) => {
        logSheetBoundaryError(error, info);
        onCaught();
      }}
    >
      {children}
    </AppErrorBoundary>
  );
}
