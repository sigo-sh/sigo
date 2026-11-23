/**
 * 交易设置抽屉内容——右侧 Sheet，标题「Trade settings」+ 双 tab「设置 / 布局」，底部按当前 tab 重置。
 *
 * 设置即时落 store（无保存按钮，底栏写明「Changes save automatically」）；重置走 store 的
 * resetTab，新增字段自动覆盖。
 *
 * `accountSettings`：账户级**服务端**设置（如 Spot Dusting）由壳注入、排在 Network 之后——本包不持有
 * 任何账户事实、也不依赖 context，只给位置与行原语；重置不触及它们（状态归服务端）。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import { Button } from "@sigla/uikit/ui/button";
import { FlatTabsList } from "@sigla/uikit/ui/flat";
import {
  SheetBody,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@sigla/uikit/ui/sheet";
import { Tabs, TabsContent, TabsTrigger } from "@sigla/uikit/ui/tabs";

import {
  setTradeSettingsDrawerTab,
  useTradeSettingsDrawerTab,
} from "../store/tradeSettingsDrawerStore";
import { tradeSettingsStore, type SettingsTab } from "../store/tradeSettingsStore";
import { ColorPreferenceField } from "./ColorPreferenceField";
import { ConfirmationsField } from "./ConfirmationsField";
import { HiddenWarningsField } from "./HiddenWarningsField";
import { InterfaceSettingsField } from "./InterfaceSettingsField";
import { LayoutResetField } from "./LayoutResetField";
import { LayoutSideField } from "./LayoutSideField";
import { NotificationSettingsField } from "./NotificationSettingsField";
import { NumberFormatField } from "./NumberFormatField";
import { OrderEntryModeField } from "./OrderEntryModeField";
import { SlippageField } from "./SlippageField";
import { TransactionDelayProtectionField } from "./TransactionDelayProtectionField";

export function TradeSettingsDrawer({
  accountSettings,
}: {
  readonly accountSettings?: ReactNode;
}): JSX.Element {
  // tab 住 store：页内入口（下单区 Max 滑点）打开时要直接定位到「设置」tab。
  const tab = useTradeSettingsDrawerTab();
  const network = useCurrentNetwork();

  return (
    <SheetContent side="right" className="max-w-full min-w-0 gap-0 border-y-0 border-r-0 p-0">
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTradeSettingsDrawerTab(value as SettingsTab);
        }}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        {/* 标题行右侧是 SheetContent 自带的关闭钮（absolute top-4 right-4），标题让出位置；
            tab 行贴底边（pb-0 + h-8），line 指示条正好压在头部分割线上 */}
        <SheetHeader className="border-border gap-3 border-b pb-0">
          <SheetTitle className="pr-8">
            <Trans>Trade settings</Trans>
          </SheetTitle>
          <FlatTabsList variant="line" className="h-8 justify-start gap-5">
            <TabsTrigger
              value="feature"
              data-testid="trade-settings-tab-feature"
              className="flex-none px-0"
            >
              <Trans>Settings</Trans>
            </TabsTrigger>
            <TabsTrigger
              value="layout"
              data-testid="trade-settings-tab-layout"
              className="flex-none px-0"
            >
              <Trans>Layout</Trans>
            </TabsTrigger>
          </FlatTabsList>
        </SheetHeader>

        <SheetBody>
          <TabsContent value="feature" className="flex-none">
            <div className="flex flex-col gap-5">
              <OrderEntryModeField />
              <ConfirmationsField />
              <SlippageField />
              <TransactionDelayProtectionField />
              {accountSettings}
              <InterfaceSettingsField />
              <NumberFormatField />
              <NotificationSettingsField />
              <HiddenWarningsField />
            </div>
          </TabsContent>
          <TabsContent value="layout" className="flex-none">
            <div className="flex flex-col gap-5">
              <LayoutSideField />
              <ColorPreferenceField />
              <LayoutResetField />
            </div>
          </TabsContent>
        </SheetBody>

        <SheetFooter className="border-border flex-row items-center justify-between gap-3 border-t px-4 py-3 [&>button]:w-auto">
          <span className="text-muted-foreground text-xs leading-4">
            <Trans>Changes save automatically</Trans>
          </span>
          <Button
            variant="ghost"
            size="small"
            data-testid="trade-settings-reset"
            onClick={() => tradeSettingsStore.getState().resetTab(tab, network)}
          >
            <Trans>Reset to default</Trans>
          </Button>
        </SheetFooter>
      </Tabs>
    </SheetContent>
  );
}
