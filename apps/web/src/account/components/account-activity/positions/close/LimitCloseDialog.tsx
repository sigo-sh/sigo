/**
 * LimitCloseDialog —— 持仓行「Limit」限价平仓弹窗（对齐设计稿 Limit Close）。
 *
 * 内容：Limit/Chase 模式下拉 + 官方说明 + Close Price 输入(+Mid 快捷) + Close Size 输入 +
 * 0~100% 滑块 + Est. PnL + Confirm。
 * 草稿、裁决与写命令在 perps 平仓票（`usePositionCloseAction` limit / chase 模式）；反馈适配在 useLimitClose。
 */
import { useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useChaseBoundaryDraft,
  usePositionCloseAction,
  type PerpMarket,
  type PerpsBboByCoin,
  type Position,
} from "@sigla/perps";
import {
  // 名字即 Trans 的占位符名（msgid 内 `{MIN_NOTIONAL_USDC}`），改名会换 msgid。
  MIN_NOTIONAL_USDC,
} from "@sigla/perps/shell";
import { formatOfficialQuote } from "@sigla/shared-kernel";
import { useReadSpotChaseActiveCount } from "@sigla/spot";
import { cn } from "@sigla/uikit/lib/utils";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import {
  FlatDialogContent,
  FlatNumberField,
  FlatSelectContent,
  FlatSelectTrigger,
} from "@sigla/uikit/ui/flat";
import { SuffixDivider } from "@sigla/uikit/ui/number-field";
import { Select, SelectGroup, SelectItem, SelectValue } from "@sigla/uikit/ui/select";

import { ChaseLifecycleDescription } from "@/layout/chase/ChaseLifecycleDescription";

import { PositionDialogHeader } from "../../../position-actions/PositionDialogHeader";
import { ChaseBoundaryInput, formatChaseBoundaryPreview } from "../../chase/ChaseBoundaryInput";
import { webChaseBoundaryPlatform } from "../../chase/chaseBoundaryStorage";
import { ChasePriceInfoRow } from "../../chase/ChasePriceInfoRow";
import { useOrderReceiptPresenter } from "../../useOrderReceiptPresenter";
import { useWriteSurfaceLifecycle } from "../../useWriteSurfaceLifecycle";
import { WriteSurfaceNotice } from "../../WriteSurfaceNotice";
import { ClosePercentageInput } from "./ClosePercentageInput";

interface LimitCloseDialogProps {
  readonly position: Position | null;
  readonly market: PerpMarket | null;
  /** 盘口 mid（allMids，Mid 快捷填价）。 */
  readonly mid: string | undefined;
  readonly bbo: PerpsBboByCoin[string] | undefined;
  readonly onOpenChange: (open: boolean) => void;
}

export function LimitCloseDialog({
  position,
  market,
  mid,
  bbo,
  onOpenChange,
}: LimitCloseDialogProps): JSX.Element {
  const open = position !== null && market !== null;
  const [mode, setMode] = useState<"limit" | "chase">("limit");
  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen) setMode("limit");
    onOpenChange(nextOpen);
  };
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <FlatDialogContent
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="limit-close-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {mode === "chase" ? <Trans>Chase Close</Trans> : <Trans>Limit Close</Trans>}
          </DialogTitle>
          {position !== null && market !== null && (
            <PositionDialogHeader position={position} market={market} />
          )}
        </DialogHeader>
        {position !== null && market !== null && (
          <LimitCloseBody
            key={position.coin}
            position={position}
            market={market}
            mid={mid}
            bbo={bbo}
            mode={mode}
            onModeChange={setMode}
            onClose={() => {
              handleOpenChange(false);
            }}
          />
        )}
      </FlatDialogContent>
    </Dialog>
  );
}

function LimitCloseBody({
  position,
  market,
  mid,
  bbo,
  mode,
  onModeChange,
  onClose,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly mid: string | undefined;
  readonly bbo: PerpsBboByCoin[string] | undefined;
  readonly mode: "limit" | "chase";
  readonly onModeChange: (mode: "limit" | "chase") => void;
  /** 写确认面关闭：门挡下（run() 已开门 UI）/ 受理 / 我已核实（ADR-0204）。 */
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useLingui();
  const readOtherChaseActiveCount = useReadSpotChaseActiveCount();
  const closeSide = position.isLong ? "sell" : "buy";
  const chaseBoundary = useChaseBoundaryDraft(
    { surface: "perps-close", market, side: closeSide, bbo },
    webChaseBoundaryPlatform,
  );
  // 与市价平仓弹窗、mobile 平仓 sheet 同一张票（ADR-0108）——estPnl 以委托价 / Chase 首腿价估算。
  const ticket = usePositionCloseAction(
    mode === "chase"
      ? {
          position,
          market,
          mode: "chase",
          bbo,
          boundary: {
            enabled: chaseBoundary.enabled,
            unit: chaseBoundary.unit,
            value: chaseBoundary.value,
          },
          readOtherChaseActiveCount,
        }
      : { position, market, mode: "limit" },
  );
  const { fields, dispatch, action: closeAction } = ticket;
  // 回执由内核分类（限价单与 Chase 启动同一信封），壳只呈现（ADR-0187）。
  const presenter = useOrderReceiptPresenter({
    phase: ticket.submissionPhase,
    loading: mode === "chase" ? t`Starting chase order…` : t`Order submitted`,
  });
  // 回执处置（关窗 / 留窗 / verify 锁）与门挡下提示归写确认面生命周期（ADR-0204）。
  const lifecycle = useWriteSurfaceLifecycle({
    phase: ticket.submissionPhase,
    close: onClose,
    unresolved: closeAction.unresolved,
  });
  const { price, estPnl, belowMinNotional } = fields;
  const chaseCurrentPrice = fields.chase?.currentPrice ?? null;
  const chasePrice =
    chaseCurrentPrice === null
      ? "—"
      : market.formatOfficialPriceFormattedForDisplay(chaseCurrentPrice, chaseCurrentPrice);
  const setPrice = (next: string): void => {
    dispatch({ type: "editPrice", price: next });
  };

  return (
    <div className="text-label flex flex-col gap-4">
      {mode === "limit" && (
        <p
          className="text-muted-foreground text-label leading-4"
          data-testid="limit-close-description"
        >
          <Trans>This will send an order to close your position at the limit price.</Trans>
        </p>
      )}

      <Select
        value={mode}
        onValueChange={(value) => {
          if (value === "limit" || value === "chase") onModeChange(value);
        }}
      >
        <FlatSelectTrigger
          aria-label={t`Close mode`}
          variant="bordered"
          size="default"
          className="rounded-control w-full"
        >
          <SelectValue />
        </FlatSelectTrigger>
        <FlatSelectContent>
          <SelectGroup>
            <SelectItem value="limit" data-testid="close-mode-limit">
              <Trans>Limit</Trans>
            </SelectItem>
            <SelectItem value="chase" data-testid="close-mode-chase">
              <Trans>Chase</Trans>
            </SelectItem>
          </SelectGroup>
        </FlatSelectContent>
      </Select>

      {mode === "limit" ? (
        <FlatNumberField
          label={t`Close Price`}
          layout="inline"
          size="md"
          testid="limit-close-price-input"
          value={price}
          invalid={fields.priceInvalid}
          onChange={setPrice}
          correct={(v) => market.roundToValidTick(v, closeSide)}
          display={(v) => market.roundToValidTick(v, closeSide)}
          suffix={
            <>
              <span className="text-muted-foreground text-label">
                <Trans>USDC</Trans>
              </span>
              <SuffixDivider />
              {/* eslint-disable-next-line no-restricted-syntax -- 井内 Mid 是内容宽文字，并用 onMouseDown 保住输入焦点。Button 最小档固定 h-6.5，会撑开价格井；不新造尺寸 */}
              <button
                type="button"
                data-testid="limit-close-mid"
                disabled={mid === undefined}
                className="text-info disabled:text-muted-foreground text-label disabled:cursor-not-allowed"
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (mid !== undefined) setPrice(market.roundToValidTick(mid, closeSide));
                }}
              >
                <Trans>Mid</Trans>
              </button>
            </>
          }
        />
      ) : (
        <>
          <ChasePriceInfoRow price={chasePrice} testId="chase-close-price" />
          {/* 稿：Chase 说明句——平多是卖单挂 ask 侧追、平空是买单挂 bid 侧追（方向同 closeSide）。 */}
          <p className="text-muted-foreground text-label leading-4" data-testid="chase-close-help">
            {position.isLong ? (
              <Trans>
                A Post Only limit order that re-prices to track the best ask until filled.
              </Trans>
            ) : (
              <Trans>
                A Post Only limit order that re-prices to track the best bid until filled.
              </Trans>
            )}
          </p>
          <ChaseBoundaryInput
            controller={chaseBoundary}
            boundaryPreview={formatChaseBoundaryPreview(
              market,
              position.isLong ? "sell" : "buy",
              fields.chase?.boundary.boundaryPrice ?? null,
            )}
          />
        </>
      )}

      <FlatNumberField
        label={t`Close Size`}
        layout="inline"
        size="md"
        testid="limit-close-size-input"
        value={fields.sizeText}
        onChange={(raw) => dispatch({ type: "editSize", raw })}
        correct={(v) => market.formatSize(v)}
        suffix={<span className="text-muted-foreground text-label">{position.coin}</span>}
      />

      <ClosePercentageInput ticket={ticket} testId="limit-close-percent-input" />

      <div className="flex items-center justify-between">
        <span className="text-muted-foreground">
          <Trans>Est. PnL</Trans>
        </span>
        <span
          className={cn(estPnl === null ? "" : estPnl.isNegative() ? "text-short" : "text-long")}
          data-testid="limit-close-pnl"
        >
          {estPnl === null
            ? "—"
            : `${estPnl.isNegative() ? "-" : "+"}$${formatOfficialQuote(estPnl.abs())} USDC`}
        </span>
      </div>

      {belowMinNotional && (
        <p className="text-short text-label" data-testid="limit-close-min-notional">
          <Trans>Minimum order value is {MIN_NOTIONAL_USDC} USDC. Increase close size.</Trans>
        </p>
      )}

      {/* 签名前强制出现、不读 CHASE_BROWSER_LIFECYCLE_WARNING 隐藏偏好（SIGLA-1225 / SIGLA-404 前提）。 */}
      {mode === "chase" && (
        <Alert variant="destructive" data-testid="chase-close-lifecycle-warning">
          <AlertDescription>
            <ChaseLifecycleDescription />
          </AlertDescription>
        </Alert>
      )}

      <WriteSurfaceNotice
        state={lifecycle.state}
        testIdPrefix="limit-close"
        onVerified={lifecycle.markVerified}
        onClose={lifecycle.dismiss}
      />

      <DialogFooter>
        <Button
          type="button"
          variant="primary"
          data-testid="limit-close-submit"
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
            <Trans>Confirm</Trans>
          )}
        </Button>
      </DialogFooter>
    </div>
  );
}
