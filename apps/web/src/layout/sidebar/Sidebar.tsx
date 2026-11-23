/**
 * Sidebar —— 全局导航（ADR-0214 §1，设计稿 web-sidebar / web-shell-states）。
 *
 * 一个组件三种形态：≥1280 展开 248 / 图标栏 64；1024–1279 强制图标栏；<1024 off-canvas 抽屉
 * （顶栏 44px 带菜单键）。收起状态全局唯一，由顶部按钮与 ⌘\ 切换（ADR-0200）。
 * 桌面壳：顶部 44px 行是窗口拖动区，红绿灯嵌在左上角。
 */
import { useEffect } from "react";
import { useLingui } from "@lingui/react/macro";
import { Link, useLocation, useParams } from "@tanstack/react-router";
import { Menu, PanelLeft, Search } from "lucide-react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Icon } from "@sigla/uikit/ui/icon";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@sigla/uikit/ui/sheet";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import logoIcon from "@/assets/icons/logo.svg";
import { openCommandPalette } from "@/layout/command/commandPaletteStore";
import { TradeSettingsEntry } from "@/layout/components/TradeSettingsEntry";
import { appHomeLink } from "@/platform/routing/appEntry";
import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";
import { dragRegionProps } from "@/platform/shell-adapter/titleBar";
import { SiglaMark } from "@/platform/shell/SiglaMark";

import { useNavItems } from "./navModel";
import { SidebarAccount } from "./SidebarAccount";
import { SidebarChats } from "./SidebarChats";
import { RailTip, SidebarNavLink } from "./SidebarItems";
import { toggleSidebar, useSidebarLayout, useSidebarStore, type SidebarForm } from "./sidebarState";

/** ⌘\ 切换：输入框内也生效（对齐设计稿 aria-keyshortcuts=Meta+Backslash），故挂 window。 */
function useSidebarShortcut(form: SidebarForm) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.code === "Backslash") {
        event.preventDefault();
        toggleSidebar(form);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [form]);
}

/** 搜索入口：打开 ⌘K 命令面板（展开态整行带 ⌘K 提示，图标栏 40×32 图标钮 + tooltip）。 */
function SearchEntry({
  rail,
  onNavigate,
}: {
  readonly rail: boolean;
  readonly onNavigate?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const label = t`Search`;
  const open = () => {
    onNavigate?.();
    openCommandPalette();
  };
  const button = (
    <Button
      type="button"
      variant="ghost"
      aria-label={rail ? label : undefined}
      aria-keyshortcuts="Meta+K"
      data-testid="sidebar-search"
      onClick={open}
      className={cn(
        "text-muted-foreground hover:text-foreground",
        rail
          ? "rounded-control mt-0.5 h-8 w-10 p-0"
          : "rounded-control text-body-lg mt-1 h-[34px] w-full justify-start gap-2.5 px-2.5 font-normal",
      )}
    >
      <Search className={rail ? "size-4" : "size-[15px] shrink-0"} aria-hidden="true" />
      {rail ? null : (
        <>
          <span className="flex-1 text-left">{label}</span>
          <span className="bg-background text-muted-foreground rounded-control text-caption px-1.5 leading-4">
            {"⌘K"}
          </span>
        </>
      )}
    </Button>
  );
  return rail ? (
    <RailTip label={label} meta="⌘K">
      {button}
    </RailTip>
  ) : (
    button
  );
}

function SidebarBody({
  rail,
  canToggle,
  form,
  onNavigate,
}: {
  readonly rail: boolean;
  readonly canToggle: boolean;
  readonly form: SidebarForm;
  readonly onNavigate?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const items = useNavItems();
  // 桌面壳：红绿灯 native 嵌在左上角，品牌标让位。
  const isDesktopShell = shellAdapter().titleBar !== null;
  const toggleLabel = rail ? t`Expand sidebar` : t`Collapse sidebar`;

  const toggle = canToggle ? (
    <Button
      type="button"
      variant="ghost"
      aria-label={toggleLabel}
      aria-keyshortcuts="Meta+Backslash"
      data-testid="sidebar-toggle"
      onClick={() => toggleSidebar(form)}
      className={cn(
        "text-muted-foreground hover:text-foreground rounded-control h-8 p-0",
        rail ? "w-10" : "w-[30px]",
      )}
    >
      <PanelLeft className="size-4" />
    </Button>
  ) : null;

  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={300}>
      <nav
        aria-label={t`Primary`}
        data-testid="sidebar"
        data-form={rail ? "rail" : "expanded"}
        className={cn("flex h-full min-h-0 flex-col pb-2", rail ? "items-center px-0" : "px-2")}
      >
        {/* 顶部 44px：桌面壳 = 拖动区（红绿灯 native 嵌入），web = 品牌标 */}
        <div
          data-testid="sidebar-top"
          {...dragRegionProps()}
          className={cn(
            "flex h-11 w-full shrink-0 items-center",
            rail ? "justify-center" : "pr-0.5 pl-1.5",
          )}
        >
          {isDesktopShell ? null : (
            <Link {...appHomeLink(locale)} aria-label="Sigla" className="flex items-center">
              {rail ? (
                <SiglaMark title="Sigla" className="text-foreground size-6" />
              ) : (
                <Icon icon={logoIcon} aria-label="Sigla" className="text-foreground h-6 w-auto" />
              )}
            </Link>
          )}
          {rail ? null : (
            <>
              <span className="flex-1" />
              {toggle}
            </>
          )}
        </div>

        {rail && toggle ? (
          <RailTip label={toggleLabel} meta="⌘\">
            {toggle}
          </RailTip>
        ) : null}

        <SearchEntry rail={rail} onNavigate={onNavigate} />

        <div className={cn("flex flex-col gap-px", rail ? "mt-2 items-center gap-1" : "mt-2.5")}>
          {items.map((item) => (
            <SidebarNavLink key={item.key} item={item} rail={rail} onNavigate={onNavigate} />
          ))}
        </div>

        <SidebarChats rail={rail} onNavigate={onNavigate} />

        {rail && <div className="flex-1" />}

        <SidebarAccount rail={rail} />
      </nav>
    </TooltipProvider>
  );
}

export function Sidebar() {
  const { form, canToggle } = useSidebarLayout();
  const drawerOpen = useSidebarStore((s) => s.drawerOpen);
  const setDrawerOpen = useSidebarStore((s) => s.setDrawerOpen);
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const isTradePage = /\/trade(\/|$)/.test(useLocation().pathname);
  useSidebarShortcut(form);

  if (form === "drawer") {
    return (
      <>
        <header
          data-testid="sidebar-drawer-bar"
          {...dragRegionProps()}
          className="bg-background flex h-11 shrink-0 items-center gap-2 px-2"
        >
          <Button
            type="button"
            variant="ghost"
            size="regular"
            iconOnly
            aria-label={t`Open menu`}
            data-testid="sidebar-drawer-trigger"
            onClick={() => setDrawerOpen(true)}
          >
            <Menu className="size-5" />
          </Button>
          <Link {...appHomeLink(locale)} aria-label="Sigla" className="flex items-center">
            <Icon icon={logoIcon} aria-label="Sigla" className="text-foreground h-6 w-auto" />
          </Link>
          {/* 抽屉形态下齿轮挂顶栏：抽屉收起时设置入口也要常驻（SIGLA-1028） */}
          {isTradePage ? (
            <span className="ml-auto flex">
              <TradeSettingsEntry />
            </span>
          ) : null}
        </header>
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent side="left" className="bg-background w-[248px] max-w-[85vw] gap-0 p-0">
            <SheetTitle className="sr-only">{t`Menu`}</SheetTitle>
            <SheetDescription className="sr-only">{t`Primary navigation`}</SheetDescription>
            <SidebarBody
              rail={false}
              canToggle={false}
              form={form}
              onNavigate={() => setDrawerOpen(false)}
            />
          </SheetContent>
        </Sheet>
      </>
    );
  }

  const rail = form === "rail";
  /*
    展开 / 收起：aside 宽度 248↔64 过渡，内容面板逐帧跟随重排（ADR-0246 Addendum 2026-11-12 的
    布局属性动画例外）。内层按目标形态定宽、aside 裁切：展开 = 整块内容被逐步揭开，收起 = 图标栏原位、
    底色收拢，过渡中不出现被挤压换行的中间态。减少动态效果时直接切换。
  */
  return (
    <aside
      data-testid="app-sidebar"
      className={cn(
        "bg-background sticky top-0 z-14 h-screen shrink-0 self-start overflow-hidden",
        "ease-standard transition-[width] duration-(--duration-slow) motion-reduce:transition-none",
        rail ? "w-16" : "w-62",
      )}
    >
      <div className={cn("h-full", rail ? "w-16" : "w-62")}>
        <SidebarBody rail={rail} canToggle={canToggle} form={form} />
      </div>
    </aside>
  );
}
