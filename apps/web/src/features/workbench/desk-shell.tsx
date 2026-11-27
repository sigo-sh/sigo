import type { ReactNode } from "react";

/**
 * 工作台整窗外壳：侧栏和主区（标签栏 / 窗格区 / 底栏）共用一套网格。
 * 有没有侧栏都渲染同一个根元素，主区在树里的位置不变，侧栏出现时不重新挂载。
 */
export function DeskShell({
  sidebar,
  sidebarCollapsed,
  dimMain,
  children,
}: {
  /** 侧栏；不传时根元素只做透明容器（`contents`），不占网格。 */
  sidebar?: ReactNode;
  /** 侧栏是否收起：只在有侧栏时生效。 */
  sidebarCollapsed: boolean;
  /** 主区是否调暗（本机 core 断开），侧栏和底栏不变。 */
  dimMain: boolean;
  /** 主区：标签栏、窗格区和底栏。 */
  children: ReactNode;
}) {
  const hasSidebar = Boolean(sidebar);
  return (
    <div
      className={hasSidebar ? "workbench-shell" : "contents"}
      data-sidebar={hasSidebar ? (sidebarCollapsed ? "collapsed" : "expanded") : undefined}
      data-core={hasSidebar && dimMain ? "lost" : undefined}
    >
      {sidebar}
      {children}
    </div>
  );
}
