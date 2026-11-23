// 挂单行分享入口（SIGLA-2145）：图标按钮的 a11y 文案需要 useLingui，故独立成组件，
// 让 `perpOpenOrderCells` 保持「纯取格函数」的形状（react-refresh 只认组件文件）。
import { useLingui } from "@lingui/react/macro";
import { Share2 } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";

export function ShareOrderButton({ onShare }: { readonly onShare: () => void }) {
  const { t } = useLingui();
  return (
    <Button
      type="button"
      size="small"
      iconOnly
      variant="ghost"
      aria-label={t`Share order`}
      data-testid="order-share"
      onClick={onShare}
    >
      <Share2 aria-hidden="true" />
    </Button>
  );
}
