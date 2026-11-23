/**
 * 超当前杠杆档位上限的补救呈现（SIGLA-724）：保证金够，但被当前杠杆下的 margin tier 名义额上限
 * 封住，降杠杆才能开更大仓位。是否给这个入口由内核问题的 `remedy` 决定，这里只负责呈现。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { PerpMarket } from "@sigla/perps";
import { FlatButton } from "@sigla/uikit/ui/flat";

import { LeverageDialog } from "@/account/components/account-activity/leverage/LeverageDialog";

/** 按钮上方的原因说明 + 直达调杠杆入口（杠杆弹窗自带「该杠杆下最大仓位」说明）。 */
export function ExceedsMaxPositionHint({ market }: { readonly market: PerpMarket }): JSX.Element {
  return (
    <p className="text-destructive text-label" data-testid="exceeds-max-position">
      <Trans>Order size exceeds the max position at your current leverage.</Trans>{" "}
      <LeverageDialog
        market={market}
        trigger={
          <FlatButton
            type="button"
            variant="link"
            className="text-foreground h-auto p-0 underline underline-offset-2"
            data-testid="exceeds-max-position-adjust-leverage"
          >
            <Trans>Adjust Leverage</Trans>
          </FlatButton>
        }
      />
    </p>
  );
}
