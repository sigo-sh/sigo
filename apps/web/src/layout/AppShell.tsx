/**
 * AppShell —— 所有 `$locale` 路由的外壳（ADR-0223 决策 7，承接 ADR-0214 的 Sidebar）。
 *
 * ≥1024：侧栏 + 右侧内嵌内容面板（`--card` 底、`rounded-surface`、四周 `--shell-gap`）；
 * <1024：抽屉顶栏 + 面板贴边、去圆角。H5（宿主 webview）无侧栏、面板贴边。
 *
 * 面板内必须渲染一个页面模板（`layout/templates/`）。交易页（Workspace 模板）同样住在这块面板里，
 * 各 pane 平铺贴边、以 1px `--border` 发丝线分隔（ADR-0223 Addendum（2026-10-31）），面板不再为它例外。
 */
import type { ReactNode } from "react";

import { cn } from "@sigla/uikit";

import { Sidebar } from "@/layout/sidebar/Sidebar";
import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";
import { dragRegionProps, windowChromeProps } from "@/platform/shell-adapter/titleBar";

interface AppShellProps {
  /** H5：宿主 webview 内嵌，无侧栏 / 抽屉顶栏 */
  readonly bare: boolean;
  readonly children: ReactNode;
}

export function AppShell({ bare, children }: AppShellProps) {
  const isDesktopShell = shellAdapter().titleBar !== null;
  return (
    /*
      --app-header-h：面板外 chrome 占去的视口高度，视口定高的模板（Workspace / Conversation）按它扣减。
      ≥1024 = 面板上下各一个 --shell-gap；<1024 = 44px 抽屉顶栏；H5 = 0。
    */
    <div
      data-slot="app-shell"
      {...windowChromeProps()}
      className={cn(
        "bg-background flex flex-1 flex-col",
        bare
          ? "[--app-header-h:0px]"
          : "[--app-header-h:2.75rem] min-[1024px]:flex-row min-[1024px]:[--app-header-h:calc(var(--shell-gap)*2)]",
      )}
    >
      {/* 桌面壳 ≥1024：面板上方 --shell-gap 那条留白也算标题栏。排在最前，后面控件的 no-drag 才能盖过它 */}
      {!bare && isDesktopShell ? (
        <div
          aria-hidden
          {...dragRegionProps()}
          className="h-shell-gap fixed inset-x-0 top-0 hidden min-[1024px]:block"
        />
      ) : null}
      {!bare && <Sidebar />}
      <div
        data-slot="app-shell-panel"
        className={cn(
          "bg-card flex min-w-0 flex-1 flex-col",
          !bare &&
            "min-[1024px]:rounded-surface min-[1024px]:m-shell-gap min-[1024px]:ring-card-edge min-[1024px]:overflow-clip min-[1024px]:ring-1",
        )}
      >
        {children}
      </div>
    </div>
  );
}
