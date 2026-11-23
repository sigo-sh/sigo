import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { PerpMarket, Position } from "@sigla/perps";

/** 持仓弹窗副标题行：`ETH-USDC · Cross · Long · 20x`（稿 12/400，「·」分隔，币对 foreground）。放在 DialogHeader 内。 */
export function PositionDialogHeader({
  position,
  market,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
}): JSX.Element {
  return (
    <div
      className="text-muted-foreground text-label flex items-center gap-1.5"
      data-testid="pos-dialog-header"
    >
      <span className="text-foreground">{market.displayName}</span>
      <span>·</span>
      <span>{position.isIsolated ? <Trans>Isolated</Trans> : <Trans>Cross</Trans>}</span>
      <span>·</span>
      <span className={position.isLong ? "text-long" : "text-short"}>
        {position.isLong ? <Trans>Long</Trans> : <Trans>Short</Trans>}
      </span>
      <span>·</span>
      <span>
        <Trans>{position.leverage}x</Trans>
      </span>
    </div>
  );
}
