/**
 * MarketCloseDialog —— 持仓行「Market」市价平仓弹窗（对齐设计稿 close-modal）。
 *
 * 纯展示 + perps 平仓票（`usePositionCloseAction` market 模式）：数量输入 / 0~100% 滑块联动
 * （默认 100=全平），草稿、裁决与写命令（反向 reduceOnly IOC 市价）都在票里。
 * 数量全程 BigNumber，size 经 market.formatSize 对齐 HL lot。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { usePositionCloseAction, type PerpMarket, type Position } from "@sigla/perps";
import {
  // 名字即 Trans 的占位符名（msgid 内 `{MIN_NOTIONAL_USDC}`），改名会换 msgid。
  MIN_NOTIONAL_USDC,
} from "@sigla/perps/shell";
import { formatOfficialQuote } from "@sigla/shared-kernel";
import { setSkipMarketCloseConfirm, useSkipMarketCloseConfirm } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent, FlatNumberField } from "@sigla/uikit/ui/flat";

import { PositionDialogHeader } from "../../../position-actions/PositionDialogHeader";
import { useOrderReceiptPresenter } from "../../useOrderReceiptPresenter";
import { useWriteSurfaceLifecycle } from "../../useWriteSurfaceLifecycle";
import { WriteSurfaceNotice } from "../../WriteSurfaceNotice";
import { ClosePercentageInput } from "./ClosePercentageInput";

interface MarketCloseDialogProps {
  /** 待平持仓；null 即关闭。 */
  readonly position: Position | null;
  readonly market: PerpMarket | null;
  /** 市价定价参考（盘口 mid，allMids）。 */
  readonly mid: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
}

export function MarketCloseDialog({
  position,
  market,
  mid,
  onOpenChange,
}: MarketCloseDialogProps): JSX.Element {
  const open = position !== null && market !== null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlatDialogContent
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="market-close-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Market Close</Trans>
          </DialogTitle>
          {position !== null && market !== null && (
            <PositionDialogHeader position={position} market={market} />
          )}
        </DialogHeader>
        {position !== null && market !== null && (
          <MarketCloseBody
            key={position.coin}
            position={position}
            market={market}
            mid={mid}
            onClose={() => {
              onOpenChange(false);
            }}
          />
        )}
      </FlatDialogContent>
    </Dialog>
  );
}

function MarketCloseBody({
  position,
  market,
  mid,
  onClose,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly mid: string | undefined;
  /** 写确认面关闭：门挡下（run() 已开门 UI）/ 受理 / 我已核实（ADR-0204）。 */
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useLingui();
  const skip = useSkipMarketCloseConfirm();
  // 与限价平仓弹窗、mobile 平仓 sheet 同一张票（ADR-0108）——Est. PnL 以 mid 作成交价近似。
  const ticket = usePositionCloseAction({ position, market, mode: "market", mid });
  const { fields, dispatch, action: closeAction } = ticket;
  // 回执由内核分类，壳只呈现（ADR-0187）；loading 读票的提交相位。
  const presenter = useOrderReceiptPresenter({
    phase: ticket.submissionPhase,
    loading: t`Order submitted`,
  });
  // 回执处置（关窗 / 留窗 / verify 锁）与门挡下提示归写确认面生命周期（ADR-0204）。
  const lifecycle = useWriteSurfaceLifecycle({
    phase: ticket.submissionPhase,
    close: onClose,
    unresolved: closeAction.unresolved,
  });
  const { sizeStr, estPnl, belowMinNotional } = fields;

  return (
    <div className="text-label flex flex-col gap-4">
      <p
        className="text-muted-foreground text-label leading-4"
        data-testid="market-close-description"
      >
        <Trans>This will attempt to immediately close the position.</Trans>
      </p>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">
            <Trans>Size</Trans>
          </span>
          <span data-testid="market-close-summary-size">
            {sizeStr} {position.coin}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">
            <Trans>Price</Trans>
          </span>
          <span data-testid="market-close-summary-price">
            <Trans context="order-type">Market</Trans>
          </span>
        </div>
      </div>

      <FlatNumberField
        label={t`Close Size`}
        layout="inline"
        size="md"
        testid="market-close-size-input"
        value={fields.sizeText}
        onChange={(raw) => dispatch({ type: "editSize", raw })}
        correct={(v) => market.formatSize(v)}
        suffix={<span className="text-muted-foreground text-label">{position.coin}</span>}
      />

      <ClosePercentageInput ticket={ticket} testId="market-close-percent-input" />

      <div className="flex items-center justify-between">
        <span className="text-muted-foreground">
          <Trans>Est. PnL</Trans>
        </span>
        <span
          className={cn(estPnl === null ? "" : estPnl.isNegative() ? "text-short" : "text-long")}
          data-testid="market-close-pnl"
        >
          {estPnl === null
            ? "—"
            : `${estPnl.isNegative() ? "-" : "+"}$${formatOfficialQuote(estPnl.abs())} USDC`}
        </span>
      </div>

      {belowMinNotional && (
        <p className="text-short text-label" data-testid="market-close-min-notional">
          <Trans>Minimum order value is {MIN_NOTIONAL_USDC} USDC. Increase close size.</Trans>
        </p>
      )}

      <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-2">
        <Checkbox
          data-testid="market-close-dont-ask"
          checked={skip}
          onCheckedChange={(c) => {
            setSkipMarketCloseConfirm(c === true);
          }}
        />
        <span>
          <Trans>Don&apos;t show this again</Trans>
        </span>
      </label>

      <WriteSurfaceNotice
        state={lifecycle.state}
        testIdPrefix="market-close"
        onVerified={lifecycle.markVerified}
        onClose={lifecycle.dismiss}
      />

      <DialogFooter>
        <Button
          type="button"
          variant="primary"
          data-testid="market-close-submit"
          disabled={closeAction.disabled || lifecycle.isLocked}
          onClick={() => {
            void lifecycle.run(closeAction, { present: presenter.present });
          }}
        >
          {closeAction.isPending ? (
            <Trans>Closing…</Trans>
          ) : fields.exceedsPosition ? (
            <Trans>Reduce Only Too Large</Trans>
          ) : (
            <Trans>Market Close</Trans>
          )}
        </Button>
      </DialogFooter>
    </div>
  );
}
