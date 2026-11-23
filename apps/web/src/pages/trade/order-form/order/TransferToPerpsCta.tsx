/**
 * TransferToPerpsCta —— Manual 账户 perps 余额为 0 时替掉 Place Order 按钮（SIGLA-1282）。
 * 判据见 `isTransferToPerpsCtaVisible`（`@sigla/account`）；点击打开内部划转弹窗，方向预设
 * Spot → Perps（对齐官方 testnet `transfer.to.perps` 分支反编译结果）。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";

export function TransferToPerpsCta({ onPress }: { readonly onPress: () => void }): JSX.Element {
  return (
    <Button
      variant="secondary"
      size="large"
      type="button"
      data-testid="transfer-to-perps-cta"
      className="w-full"
      onClick={onPress}
    >
      <Trans>Transfer to Perps</Trans>
    </Button>
  );
}
