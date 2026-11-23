/**
 * ReverseDialog —— 持仓行 Reverse 确认弹窗（对齐设计稿 `pc/reverse-modal.jsx`）：
 * 当前持仓卡 → 反向持仓卡 + 交易摘要（Size / Price / Est. Liquidation Price）+ 风险说明 +
 * 「不再提示」+ Cancel / Confirm Reverse。块与排布归稿，摘要三行是 HL parity（ADR-0061 两轴）。
 * 提交编排在 `useReverseActions`（2×size 反向市价单），摘要派生在 `useReverseEstimate`，本层纯展示。
 */
import type { JSX, ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import {
  useReverseActions,
  useReverseEstimate,
  type PerpMarket,
  type Position,
} from "@sigla/perps";
import { setSkipReverseConfirm, useSkipReverseConfirm } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";

import { AssetLogo } from "@/platform/asset-branding/AssetLogo";
import { currentPerpAssetLogoIdentity } from "@/platform/asset-branding/identity";

import { useOrderReceiptPresenter } from "../../useOrderReceiptPresenter";
import { useWriteSurfaceLifecycle } from "../../useWriteSurfaceLifecycle";
import { WriteSurfaceNotice } from "../../WriteSurfaceNotice";

interface ReverseDialogProps {
  readonly position: Position | null;
  readonly market: PerpMarket | null;
  /** 反手的市价参考；缺失即不可提交（判定在 `useReverseAction` 内）。 */
  readonly mid: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
}

/** 币标缺失时的首字母圆标降级。 */
function CoinFallback({ coin }: { readonly coin: string }): JSX.Element {
  const raw = coin.startsWith("k") ? coin.slice(1) : coin;
  return (
    <span
      aria-hidden="true"
      className="bg-fill-2 text-muted-foreground text-label absolute inset-0 flex items-center justify-center rounded-full"
    >
      {raw.slice(0, 2).toUpperCase()}
    </span>
  );
}

/** 稿 PosCard：币标 + 币对 / 方向 / 杠杆 chip / Perpetual，右侧 Size。 */
function ReversePositionCard({
  position,
  market,
  isLong,
  testid,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly isLong: boolean;
  readonly testid: string;
}): JSX.Element {
  return (
    <div
      className="bg-fill-2 rounded-container flex items-center gap-3 px-4 py-3"
      data-testid={testid}
    >
      <AssetLogo
        identity={currentPerpAssetLogoIdentity(position.coin)}
        size={34}
        fallback={<CoinFallback coin={position.coin} />}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          <span className="text-foreground text-label leading-5">{market.displayName}</span>
          <span className={cn("text-label", isLong ? "text-long" : "text-short")}>
            {isLong ? <Trans>Long</Trans> : <Trans>Short</Trans>}
          </span>
          <span className="bg-card text-muted-foreground rounded-control text-label px-1.25 py-px">
            <Trans>{position.leverage}x</Trans>
          </span>
        </div>
        <span className="text-muted-foreground text-label">
          <Trans>Perpetual</Trans>
        </span>
      </div>
      <div className="ml-auto flex flex-col items-end gap-0.5">
        <span className="text-muted-foreground text-label">
          <Trans>Size</Trans>
        </span>
        <span className="text-foreground text-label leading-5">
          {market.formatSizeForDisplay(position.absSize)} {position.coin}
        </span>
      </div>
    </div>
  );
}

/** 摘要行：左标签、右数值。 */
function SummaryRow({
  label,
  value,
  testid,
}: {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly testid: string;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-foreground" data-testid={testid}>
        {value}
      </span>
    </div>
  );
}

export function ReverseDialog({
  position,
  market,
  mid,
  onOpenChange,
}: ReverseDialogProps): JSX.Element {
  const { t } = useLingui();
  const skip = useSkipReverseConfirm();
  const reverseActionFor = useReverseActions();
  // 反手与平仓、下单共用同一处门 × 裁决 × in-flight 折叠（ADR-0108）。
  const reverseAction = reverseActionFor({
    command:
      position !== null && market !== null && mid !== undefined ? { position, market, mid } : null,
  });
  // 回执由内核分类，壳只呈现（ADR-0187）。
  const presenter = useOrderReceiptPresenter({
    phase: reverseActionFor.submissionPhase,
    loading: t`Order submitted`,
  });
  // 回执处置（关窗 / 留窗 / verify 锁）与门挡下提示归写确认面生命周期（ADR-0204）。
  const lifecycle = useWriteSurfaceLifecycle({
    phase: reverseActionFor.submissionPhase,
    close: () => {
      onOpenChange(false);
    },
    unresolved: reverseAction.unresolved,
  });
  const estimate = useReverseEstimate({ position, market, mid });
  const open = position !== null && market !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) lifecycle.dismiss();
      }}
    >
      <FlatDialogContent
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="reverse-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Reverse Position</Trans>
          </DialogTitle>
        </DialogHeader>
        {position !== null && market !== null && (
          <div className="text-label flex flex-col">
            <ReversePositionCard
              position={position}
              market={market}
              isLong={position.isLong}
              testid="reverse-from"
            />
            <div className="text-muted-foreground flex justify-center py-1">
              <ChevronDown className="size-4.5" aria-hidden="true" />
            </div>
            <ReversePositionCard
              position={position}
              market={market}
              isLong={!position.isLong}
              testid="reverse-to"
            />

            <div className="mt-4 flex flex-col gap-2">
              <SummaryRow
                label={<Trans>Size</Trans>}
                testid="reverse-order-size"
                value={
                  estimate === null
                    ? "—"
                    : `${market.formatSizeForDisplay(estimate.orderSize)} ${position.coin}`
                }
              />
              <SummaryRow
                label={<Trans>Price</Trans>}
                testid="reverse-price"
                value={<Trans context="order-type">Market</Trans>}
              />
              <SummaryRow
                label={<Trans>Est. Liquidation Price</Trans>}
                testid="reverse-est-liq"
                value={
                  estimate === null
                    ? "—"
                    : estimate.liquidationPrice === null
                      ? "N/A"
                      : market.formatOfficialPriceFormatted(estimate.liquidationPrice)
                }
              />
            </div>

            <p className="text-muted-foreground text-label mt-4 leading-4 font-normal">
              <Trans>
                If available margin is insufficient, the reverse order will be canceled. Due to
                market conditions, per-order size limits, and slippage, the reversed quantity may
                differ from expected — a 100% reverse is not guaranteed.
              </Trans>
            </p>

            <label className="text-muted-foreground text-label mt-4 mb-[18px] flex cursor-pointer items-center gap-2">
              <Checkbox
                data-testid="reverse-dont-remind"
                checked={skip}
                onCheckedChange={(c) => {
                  setSkipReverseConfirm(c === true);
                }}
              />
              <span>
                <Trans>Don&apos;t show this again</Trans>
              </span>
            </label>

            <WriteSurfaceNotice
              state={lifecycle.state}
              testIdPrefix="reverse"
              className="mb-4"
              onVerified={lifecycle.markVerified}
              onClose={lifecycle.dismiss}
            />

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={lifecycle.dismiss}>
                <Trans>Cancel</Trans>
              </Button>
              <Button
                type="button"
                variant="primary"
                data-testid="reverse-submit"
                disabled={reverseAction.disabled || lifecycle.isLocked}
                loading={reverseAction.isPending}
                onClick={() => {
                  void lifecycle.run(reverseAction, { present: presenter.present });
                }}
              >
                <Trans>Confirm Reverse</Trans>
              </Button>
            </DialogFooter>
          </div>
        )}
      </FlatDialogContent>
    </Dialog>
  );
}
