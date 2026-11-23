import { Trans } from "@lingui/react/macro";
import { LogOut } from "lucide-react";

import { cn } from "@sigla/uikit";
import { FlatButton } from "@sigla/uikit/ui/flat";

import { POPOVER_MENU_ROW_CLASS } from "./account-popover/shared/PopoverFrame";

interface Props {
  dataTestId?: string;
  onClick: () => void | Promise<void>;
}

/**
 * Logout 按钮 —— 纯呈现，登出动作由调用方经 `onClick` 给（`useHyperliquidAuth().logout`
 * 结束设备会话 + 撤销设备 agent，ADR-0207 §6）。本组件不认识任何钱包 SDK。样式是 popover 菜单行：muted，hover 转跌色。
 */
export const Logout = ({ dataTestId, onClick }: Props) => {
  return (
    <FlatButton
      type="button"
      variant="ghost"
      size="small"
      className={cn(POPOVER_MENU_ROW_CLASS, "text-muted-foreground hover:text-short")}
      data-testid={dataTestId}
      onClick={() => {
        void onClick();
      }}
    >
      <LogOut className="size-3.5" />
      <Trans>Log out</Trans>
    </FlatButton>
  );
};
