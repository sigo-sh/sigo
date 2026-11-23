// 仅进 canvas bundle 的运行时件（不属 uikit）：让浮层件在 artboard 内渲染打开态。
// 浮层默认 portal 到 document.body：既脱离 artboard 的 `data-theme`（取不到主题 token），
// 又让 `fixed inset-0` 盖满整个 canvas。OverlayScope 自己持有 `data-theme` 并充当 portal 挂载点。
// eslint-disable-next-line import-x/no-extraneous-dependencies -- react 经 build.mjs 的 react-globals 指向 window.React，非本包运行期依赖
import * as React from "react";

import { PortalContainerProvider } from "@sigla/uikit/ui/portal-container";

export interface OverlayScopeProps extends React.HTMLAttributes<HTMLDivElement> {
  /** design-tokens 的 mode id：web-dark / web-light / mobile-dark / mobile-light */
  theme: string;
}

export function OverlayScope({ theme, style, children, ...props }: OverlayScopeProps) {
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);
  return (
    <div
      {...props}
      ref={setContainer}
      data-theme={theme}
      data-overlay-scope=""
      // transform 让 `position: fixed` 的 overlay 以本容器（而非视口）为包含块
      style={{
        position: "relative",
        transform: "translateZ(0)",
        background: "var(--background)",
        color: "var(--foreground)",
        ...style,
      }}
    >
      {/* 容器就绪后才渲染子树，defaultOpen 的浮层首帧就能 portal 进来 */}
      {container ? (
        <PortalContainerProvider container={container}>{children}</PortalContainerProvider>
      ) : null}
    </div>
  );
}
