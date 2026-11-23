/**
 * 下单栏外壳（稿 `Order form` 面板）：36px 页签头 + 滚动内容区。
 *
 * 页签头 `Order` / `Bot` 两项（ADR-0214 §3 预留、ADR-0201 §1）；`Bot` 的状态在 `useTradeBotDock`，
 * 记住上次停的 tab，外部入口（⌘J / 左栏头像 / 行入口）可直接切过来。下单表单切走时只藏不卸载（草稿不丢），
 * Bot 线程切走即卸载（断 WS，屏需求归零）。compact 无页头：恒显示下单表单。
 * 右端交易设置齿轮：原住 Sidebar，页头票落地后迁到这里；< 1024 抽屉形态时齿轮挂抽屉顶栏，
 * 此处隐藏避免双入口。compact（≤1000 / spot·outcome ≤767）整条页头隐藏——下单走底部抽屉。
 */
import type { JSX, ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { cn } from "@sigla/uikit";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { TradeSettingsEntry } from "@/layout/components/TradeSettingsEntry";
import { useTradeBotDock } from "@/platform/bot/tradeBotDock";

export interface OrderPanelShellProps {
  readonly children: ReactNode;
  /** 内容区 padding / 布局类；各 kind 表单自带间距，默认不加。 */
  readonly bodyClassName?: string;
  /** `Bot` tab 的内容（由区块根 `tradeSlots` 装配，order-form 与 bot-dock 是兄弟面不互引）。 */
  readonly botPanel: ReactNode;
}

export function OrderPanelShell({
  children,
  bodyClassName,
  botPanel,
}: OrderPanelShellProps): JSX.Element {
  const { t } = useLingui();
  const tab = useTradeBotDock((state) => state.tab);
  const setTab = useTradeBotDock((state) => state.setTab);
  return (
    <div className="trade-card flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <div
        data-testid="order-panel-tabs"
        className="flex h-9 shrink-0 items-stretch gap-4 px-3 shadow-[inset_0_-1px_0_0_var(--border)] group-data-[layout-mode=compact]/trade:hidden"
      >
        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value === "bot" ? "bot" : "order")}
          className="gap-0"
        >
          <TabsList variant="line" aria-label={t`Order panel`} className="h-full">
            <TabsTrigger value="order" data-testid="order-panel-tab-order">
              <Trans context="order-action">Order</Trans>
            </TabsTrigger>
            <TabsTrigger value="bot" data-testid="order-panel-tab-bot">
              <Trans>Bot</Trans>
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <span className="flex-1" />
        <span className="flex items-center max-[1023px]:hidden">
          <TradeSettingsEntry size="compact" />
        </span>
      </div>
      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto",
          bodyClassName,
          // 稿 compact 无页头，Bot tab 不可达：此时恒显示下单表单
          tab === "bot" && "hidden group-data-[layout-mode=compact]/trade:block",
        )}
      >
        {children}
      </div>
      {tab === "bot" && (
        <div
          className="min-h-0 flex-1 group-data-[layout-mode=compact]/trade:hidden"
          data-testid="order-panel-bot"
        >
          {botPanel}
        </div>
      )}
    </div>
  );
}
