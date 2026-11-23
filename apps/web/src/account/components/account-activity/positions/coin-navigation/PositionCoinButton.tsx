/**
 * PositionCoinButton —— 持仓行 Coin 单元格的可点击切币按钮（纯展示，ADR-0018）。
 *
 * 点击 → onSelect（父级绑定 `selectMarket(coin)`，同币 no-op 由中央 guard 兜，本组件不判断）。
 * 用 uikit Button（禁手搓 <button>，白拿 focus-visible 键盘可达）；方向色条与文字共用
 * long/short 语义色，ghost + h-auto p-0 抹平表格行高，hover scale-105 动画提示可点。
 */
import type { JSX } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

export interface PositionCoinButtonProps {
  /** 市场标签（账户活动表口径：perps 只印 coin，如 `ETH`），同时作为按钮可见文字。 */
  readonly displayName: string;
  /** 多空方向，决定文字配色。 */
  readonly isLong: boolean;
  /** 点击切币回调。 */
  readonly onSelect: () => void;
}

// 带插值的文案走组件外纯函数 + `msg`：组件内 `t`…${}` 是带插值的 tagged template，React Compiler 不支持。
function switchToLabel(i18n: I18n, displayName: string): string {
  return i18n._(msg`Switch to ${displayName}`);
}

export function PositionCoinButton({
  displayName,
  isLong,
  onSelect,
}: PositionCoinButtonProps): JSX.Element {
  const { i18n } = useLingui();
  return (
    <Button
      variant="ghost"
      size="small"
      onClick={onSelect}
      aria-label={switchToLabel(i18n, displayName)}
      className={cn(
        "h-auto gap-2 p-0 font-bold transition-transform duration-150 ease-out hover:scale-105 hover:bg-transparent",
        isLong ? "text-long" : "text-short",
      )}
    >
      {/* SIGLA-28 已确认设计稿尺寸为 3×18px；颜色仍走 long/short 语义 token。 */}
      <span
        aria-hidden="true"
        className={cn("rounded-control h-[18px] w-[3px] shrink-0", isLong ? "bg-long" : "bg-short")}
      />
      {displayName}
    </Button>
  );
}
