import { Direction } from "radix-ui";
import * as React from "react";

/**
 * 读写 Radix 的文本方向上下文。Herdbeat 暂无 RTL 装配，但通用组件（滑块、菜单、
 * 方向敏感的浮层定位）需要可显式声明的 `dir`，避免散落到调用点。
 */
function DirectionProvider({
  dir,
  direction,
  children,
}: React.ComponentProps<typeof Direction.DirectionProvider> & {
  direction?: React.ComponentProps<typeof Direction.DirectionProvider>["dir"];
}) {
  return (
    <Direction.DirectionProvider dir={direction ?? dir}>{children}</Direction.DirectionProvider>
  );
}

const useDirection = Direction.useDirection;

export { DirectionProvider, useDirection };
