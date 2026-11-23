/**
 * 交易设置入口——齿轮 icon button，开右侧设置抽屉。
 *
 * 自包含：Sheet 把 trigger 与抽屉内容共置，挂在交易页 header 即同时挂载抽屉。
 * `accountSettings` 原样透传给抽屉（壳注入的账户级服务端设置段）。
 */
import { useEffect, type JSX, type ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { SettingsIcon } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { Sheet, SheetTrigger } from "@sigla/uikit/ui/sheet";

import {
  cancelTradeSettingsDrawerReset,
  scheduleTradeSettingsDrawerReset,
  setTradeSettingsDrawerOpen,
  useTradeSettingsDrawerOpen,
} from "../store/tradeSettingsDrawerStore";
import { TradeSettingsDrawer } from "./TradeSettingsDrawer";

export function TradeSettingsTrigger({
  accountSettings,
  size = "default",
}: {
  readonly accountSettings?: ReactNode;
  /** `compact`：下单栏页签头内的 24px 小按钮（稿）；默认是整页顶栏尺寸。 */
  readonly size?: "default" | "compact" | undefined;
}): JSX.Element {
  // 开合状态住 store：页内其他入口（下单区 Max 滑点）也要能打开这同一个抽屉。
  const open = useTradeSettingsDrawerOpen();
  const { t } = useLingui();
  // 状态在模块级 ⇒ 卸载（离开交易页）时必须复位，否则回到交易页抽屉会自己弹开、tab 也停在 feature。
  // 复位排队而非立刻执行：切数字格式的 key 重挂会让本组件卸载后立刻挂回，挂载时撤销复位，抽屉不被关掉。
  useEffect(() => {
    cancelTradeSettingsDrawerReset();
    return scheduleTradeSettingsDrawerReset;
  }, []);

  return (
    <Sheet open={open} onOpenChange={setTradeSettingsDrawerOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="regular"
          iconOnly
          aria-label={t`Trade settings`}
          data-testid="trade-settings-trigger"
          className={size === "compact" ? "size-6 rounded-md" : undefined}
        >
          <SettingsIcon className={size === "compact" ? "size-3.5" : "size-5"} />
        </Button>
      </SheetTrigger>
      <TradeSettingsDrawer accountSettings={accountSettings} />
    </Sheet>
  );
}
