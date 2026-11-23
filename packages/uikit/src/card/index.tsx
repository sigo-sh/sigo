// 组件卡声明（ADR-0228 决策 2）：`<name>.card.tsx` 放在组件源文件旁，具名导出 `card`（一张）或 `cards`（多张）。
// 只被 tooling/design-system 的生成器消费（DS artifact 组件卡 + canvas Web kit 板），不进 uikit 包根 / 发布产物。
/* eslint-disable react-refresh/only-export-components -- 卡片版面件与分组常量同住一个入口，不是 HMR 组件文件 */
import * as React from "react";

import { PortalContainerProvider } from "../ui/portal-container";

/** Web kit 页的分组，也是板的顺序（web-kit-<group>.dc.html） */
export const CARD_GROUPS = [
  "Actions",
  "Inputs",
  "Navigation",
  "Overlays",
  "Display",
  "Patterns",
  "Templates",
] as const;
export type CardGroup = (typeof CARD_GROUPS)[number];

export interface ComponentCard {
  /** 卡 id：PascalCase、全局唯一；DS artifact 里是 components/<name>/ */
  name: string;
  group: CardGroup;
  /** 卡片内容区高度（px）；同时决定 Web kit 板高度，内容溢出即按这个裁掉，所以要写够 */
  height: number;
  /** 变体矩阵 / children 组合。主题由外层 data-theme 决定，卡不关心 */
  render: () => React.ReactNode;
}

/** `*.card.tsx` 的导出形状：`card`（单张）或 `cards`（多张），二选一 */
export interface CardModule {
  card?: ComponentCard;
  cards?: readonly ComponentCard[];
}

/** 变体矩阵的一行：左侧小标签 + 一排件 */
export function Row({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {label ? (
        <span className="type-caption text-muted-foreground w-20 shrink-0">{label}</span>
      ) : null}
      {children}
    </div>
  );
}

/**
 * 浮层的舞台：固定尺寸的相对定位盒，浮层 portal 进来（`fixed inset-0` 以它为包含块），
 * 于是 Dialog / Sheet / Drawer 的模态打开态可以直接摆在 artboard 里，不盖住整张画布。
 */
export function Stage({
  width = 480,
  height = 280,
  children,
}: {
  width?: number;
  height?: number;
  children: React.ReactNode;
}) {
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);
  return (
    <div
      ref={setContainer}
      className="rounded-surface border-border bg-background text-foreground relative shrink-0 overflow-hidden border"
      // transform 让 `position: fixed` 的浮层以本容器（而非视口）为包含块
      style={{ width, height, transform: "translateZ(0)" }}
    >
      {container ? (
        <PortalContainerProvider container={container}>{children}</PortalContainerProvider>
      ) : null}
    </div>
  );
}

/* eslint-enable react-refresh/only-export-components -- 与文件头的 disable 成对 */
