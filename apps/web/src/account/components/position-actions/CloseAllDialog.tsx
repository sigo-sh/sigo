/**
 * CloseAllDialog —— Positions 表「Close All」共享批量平仓弹窗（Market / Limit at Mid）。
 *
 * 内容：标题 + 全部开仓列表(币对｜方向｜杠杆｜size) + 模式选择 + TP/SL 提示 + 确认。
 * 提交由 `@sigla/perps` `useCloseAllPositionsAction`（一次签名批量提交）跑完并分类成回执，
 * 本目录 `useCloseAllReceiptPresenter` 只呈现（ADR-0311）。命令载荷类型 `CloseAllItem` / `CloseAllMode` 由 `.` 门发布。
 *
 * 交易设置「Hold to close all positions」开启时（SIGLA-1027），确认键换成长按键：按满
 * `HOLD_TO_CLOSE_ALL_MS` 才走同一个 `onConfirm`——只改触发方式，不改单据。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";

import type { CloseAllItem, CloseAllMode } from "@sigla/perps";
import { useHoldToCloseAll, useHoldToConfirm } from "@sigla/trade-settings";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@sigla/uikit/ui/field";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";
import { HoldButton } from "@sigla/uikit/ui/hold-button";
import { RadioGroup, RadioGroupItem } from "@sigla/uikit/ui/radio-group";

interface CloseAllDialogProps {
  readonly open: boolean;
  readonly items: ReadonlyArray<CloseAllItem>;
  /** Market 筛选收窄到单一市场（Active 或指定市场）时的币种；有值 = items 只是可见的那部分，文案要讲明白（SIGLA-352）。 */
  readonly filteredCoin?: string;
  readonly isPending: boolean;
  /** 上一次提交结果不明（受理的腿可能已成交）：锁确认键，只引导核实，不劝重发。 */
  readonly unconfirmed: boolean;
  readonly mode: CloseAllMode;
  readonly onModeChange: (mode: CloseAllMode) => void;
  readonly onConfirm: (mode: CloseAllMode) => void;
  readonly onOpenChange: (open: boolean) => void;
}

export function CloseAllDialog({
  open,
  items,
  filteredCoin,
  isPending,
  unconfirmed,
  mode,
  onModeChange,
  onConfirm,
  onOpenChange,
}: CloseAllDialogProps): JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlatDialogContent
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="close-all-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Confirm Close All</Trans>
          </DialogTitle>
        </DialogHeader>

        <div className="text-label flex flex-col gap-2">
          {filteredCoin ? (
            <p className="text-muted-foreground text-label" data-testid="close-all-filter-note">
              <Trans>
                Only your {filteredCoin} positions are listed — positions on other markets stay
                open.
              </Trans>
            </p>
          ) : null}
          {/* 稿 close-all-modal：行卡圆角 10 / 内距 10×12，币对 / 方向 / 杠杆 chip / size 全 12/400、不等宽 */}
          <div className="flex flex-col gap-2">
            {items.map(({ position, market }) => (
              <div
                key={position.coin}
                className="bg-fill-2 rounded-container flex items-center justify-between px-3 py-2.5"
              >
                <div className="text-label flex items-center gap-2">
                  <span className="text-foreground">{market.displayName}</span>
                  <span className={position.isLong ? "text-long" : "text-short"}>
                    {position.isLong ? <Trans>Long</Trans> : <Trans>Short</Trans>}
                  </span>
                  <span className="bg-fill-2 text-muted-foreground rounded-control px-1.25 py-px">
                    <Trans>{position.leverage}x</Trans>
                  </span>
                </div>
                <span className="text-label">
                  {market.formatSize(position.absSize)} {position.coin}
                </span>
              </div>
            ))}
          </div>

          <FieldSet className="gap-2">
            <FieldLegend className="sr-only">
              <Trans>Close mode</Trans>
            </FieldLegend>
            <RadioGroup
              className="gap-2.5 py-1"
              value={mode}
              onValueChange={(value) => {
                if (value === "market" || value === "limitAtMid") onModeChange(value);
              }}
            >
              <Field orientation="horizontal">
                <RadioGroupItem
                  id="close-all-market"
                  value="market"
                  data-testid="close-all-mode-market"
                />
                <FieldLabel htmlFor="close-all-market">
                  <Trans>Market Close</Trans>
                </FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <RadioGroupItem
                  id="close-all-limit-at-mid"
                  value="limitAtMid"
                  data-testid="close-all-mode-limit-at-mid"
                />
                <FieldLabel htmlFor="close-all-limit-at-mid">
                  <Trans>Limit Close at Mid Price</Trans>
                </FieldLabel>
              </Field>
            </RadioGroup>
          </FieldSet>

          {/* 稿：warning 12% 底 + 告警图标 */}
          <p className="bg-warning/15 text-muted-foreground rounded-container text-label flex items-start gap-2.5 px-3 py-3 leading-4">
            <AlertTriangle className="text-warning mt-px size-4 shrink-0" aria-hidden="true" />
            <Trans>
              This will close all your positions and cancel their associated TP/SL orders.
            </Trans>
          </p>

          {unconfirmed && (
            <p className="text-warning text-label" data-testid="close-all-unconfirmed">
              <Trans>
                We couldn&apos;t confirm whether your positions were closed. Check your positions
                before trying again.
              </Trans>
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              <Trans>Cancel</Trans>
            </Button>
            <CloseAllConfirmButton
              mode={mode}
              disabled={items.length === 0 || unconfirmed}
              isPending={isPending}
              onConfirm={onConfirm}
            />
          </DialogFooter>
        </div>
      </FlatDialogContent>
    </Dialog>
  );
}

/** 确认键：按交易设置在单击键与长按键之间切换（SIGLA-1027）。 */
function CloseAllConfirmButton({
  mode,
  disabled,
  isPending,
  onConfirm,
}: {
  readonly mode: CloseAllMode;
  readonly disabled: boolean;
  readonly isPending: boolean;
  readonly onConfirm: (mode: CloseAllMode) => void;
}): JSX.Element {
  const holdToCloseAll = useHoldToCloseAll();
  const hold = useHoldToConfirm({
    onConfirm: () => onConfirm(mode),
    disabled: disabled || isPending,
  });

  const label = closeAllConfirmLabel(mode, holdToCloseAll);

  if (holdToCloseAll) {
    return (
      <HoldButton
        variant="destructive"
        data-testid="close-all-submit"
        disabled={disabled}
        loading={isPending}
        progress={hold.progress}
        onHoldStart={hold.start}
        onHoldEnd={hold.cancel}
      >
        {label}
      </HoldButton>
    );
  }

  return (
    <Button
      type="button"
      variant="destructive"
      data-testid="close-all-submit"
      disabled={disabled}
      loading={isPending}
      onClick={() => onConfirm(mode)}
    >
      {label}
    </Button>
  );
}

/** 确认键文案：Market / Limit at Mid × 单击 / 长按（hold 文案对齐官方）。 */
function closeAllConfirmLabel(mode: CloseAllMode, hold: boolean): JSX.Element {
  if (mode === "market") {
    return hold ? <Trans>Hold to Market Close</Trans> : <Trans>Confirm Market Close</Trans>;
  }
  return hold ? (
    <Trans>Hold to Limit Close at Mid</Trans>
  ) : (
    <Trans>Confirm Limit Close at Mid</Trans>
  );
}
