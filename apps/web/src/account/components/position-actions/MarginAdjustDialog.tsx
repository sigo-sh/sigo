/**
 * MarginAdjustDialog —— 持仓行 Margin 铅笔触发的共享「逐仓加/减保证金」弹窗。
 *
 * 渲染 `@sigla/perps` 的逐仓保证金票（`useAdjustMarginAction`）：Add/Remove 下拉（内部 reduce 对应
 * ntli 负号）、金额输入 ↔ % 滑块 ↔ % 小框联动；可提交裁决、写动作与回执分类都在票里（ADR-0311），本组件
 * 只呈现回执（`useMarginAdjustReceiptPresenter`）并按 `writeReceiptDisposition` 关 / 留窗：受理关；被拒 /
 * 未发出留窗可改可重提；结果不明留窗且票锁提交（只能关窗核实）。
 *
 * 口径（CONTEXT「逐仓保证金调整」）：
 * - Max Addable：按账户 abstraction × 该市场所属 dex 抵押币四分支裁决（SIGLA-1311，
 *   `useMarginAdjustMaxAddable` 算好传入），不再恒取主 DEX `account.availableToTrade`
 * - Max Reducible = MarginService.maxReducibleMargin（= marginUsed − max(维持保证金,10% notional)）
 * - mark 由 caller 传入打开时**快照**（编辑时预览不跳）；金额全程 BigNumber，NaN 守卫
 * - 金额单位（Position margin / Amount / Max）= 该 dex 抵押币符号（`collateralSymbol`），未就绪兜底 USDC
 */
import { useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { writeReceiptDisposition } from "@sigla/account/shell";
import { useAdjustMarginAction, type PositionActionTarget } from "@sigla/perps";
import { acceptsOrderSizePercentInput } from "@sigla/perps/shell";
import { formatCapacityQuote, formatOfficialQuote, formatPercent } from "@sigla/shared-kernel";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import {
  FlatDialogContent,
  FlatNumberField,
  FlatSelectContent,
  FlatSelectTrigger,
} from "@sigla/uikit/ui/flat";
import { Select, SelectGroup, SelectItem, SelectValue } from "@sigla/uikit/ui/select";
import { RatioSlider } from "@sigla/widgets";

import { PositionDialogHeader } from "./PositionDialogHeader";
import { useMarginAdjustReceiptPresenter } from "./useMarginAdjustReceiptPresenter";

type Tab = "add" | "reduce";

function isTab(value: string): value is Tab {
  return value === "add" || value === "reduce";
}

interface MarginAdjustDialogProps {
  /** 待调整持仓（逐仓）；null 即关闭。 */
  readonly target: PositionActionTarget | null;
  /** 打开时 mark 快照（用于 notional / liq 预览口径）。 */
  readonly markPx: string | undefined;
  /** 加保证金上限（SIGLA-1311 按账户 abstraction × dex 抵押币四分支裁决，`useMarginAdjustMaxAddable`）。 */
  readonly maxAddable: BigNumber | undefined;
  /** 该市场所属 dex 的抵押币符号；未就绪时按 USDC 兜底（历史口径，HIP-3 非 USDC 抵押市场极少数）。 */
  readonly collateralSymbol: string | undefined;
  /** 关闭（含提交落地后自动关闭）。 */
  readonly onOpenChange: (open: boolean) => void;
}

export function MarginAdjustDialog({
  target,
  markPx,
  maxAddable,
  collateralSymbol,
  onOpenChange,
}: MarginAdjustDialogProps): JSX.Element {
  const open = target !== null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlatDialogContent
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="margin-adjust-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Adjust Margin</Trans>
          </DialogTitle>
          {target !== null && (
            <PositionDialogHeader position={target.position} market={target.market} />
          )}
          <DialogDescription>
            <Trans>
              Decrease the chance of liquidation by adding more margin or remove excess margin to
              use for other positions.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        {target !== null && (
          <MarginAdjustBody
            key={target.position.coin}
            target={target}
            markPx={markPx}
            maxAddable={maxAddable}
            collateralSymbol={collateralSymbol}
            onSubmitted={() => {
              onOpenChange(false);
            }}
          />
        )}
      </FlatDialogContent>
    </Dialog>
  );
}

function MarginAdjustBody({
  target,
  markPx,
  maxAddable,
  collateralSymbol,
  onSubmitted,
}: {
  readonly target: PositionActionTarget;
  readonly markPx: string | undefined;
  readonly maxAddable: BigNumber | undefined;
  readonly collateralSymbol: string | undefined;
  readonly onSubmitted: () => void;
}): JSX.Element {
  const { t } = useLingui();
  const unit = collateralSymbol ?? "USDC";
  const { fields, dispatch, action } = useAdjustMarginAction({
    target,
    markPrice: markPx,
    maxAddable,
  });
  const presenter = useMarginAdjustReceiptPresenter(action.isPending);
  const { position, market } = target;
  const { tab, amount, max, percent } = fields;
  const setPercent = (next: number): void => {
    dispatch({ type: "setPercent", percent: next });
  };
  // % 小框的编辑缓冲：聚焦输入期显示用户原串（空串不改金额），失焦回落 fields.percent 的整数投影。
  const [percentText, setPercentText] = useState<string | null>(null);

  return (
    <div className="text-label flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground">
          <Trans>Current margin for {market.displayName}</Trans>
        </span>
        <span>
          {/* 当前保证金是只读对账值（镜像 HL 权威 marginUsed），走镜像门与 trade 面逐位一致 */}
          <Trans>
            {formatOfficialQuote(position.marginUsed)} {unit}
          </Trans>
        </span>
      </div>

      <Select
        value={tab}
        onValueChange={(value) => {
          if (isTab(value)) dispatch({ type: "setTab", tab: value });
        }}
      >
        <FlatSelectTrigger
          aria-label={t`Margin mode`}
          variant="bordered"
          size="default"
          className="rounded-control"
        >
          <SelectValue />
        </FlatSelectTrigger>
        <FlatSelectContent>
          <SelectGroup>
            <SelectItem value="add" data-testid="margin-adjust-mode-add">
              <Trans>Add</Trans>
            </SelectItem>
            <SelectItem value="reduce" data-testid="margin-adjust-mode-remove">
              <Trans>Remove</Trans>
            </SelectItem>
          </SelectGroup>
        </FlatSelectContent>
      </Select>

      <FlatNumberField
        label={t`Amount`}
        layout="inline"
        size="md"
        testid="margin-adjust-amount"
        value={amount}
        onChange={(next) => {
          dispatch({ type: "setAmount", amount: next });
        }}
        placeholder={t`Enter amount`}
        suffix={<span className="text-muted-foreground text-label">{unit}</span>}
      />

      {/* 稿：滑块与 % 小框同行（gap 10 / 框 56×26），形态同平仓弹窗的 ClosePercentageInput。 */}
      <div className="flex items-center gap-2.5 px-1">
        <div className="min-w-0 flex-1">
          <RatioSlider value={percent} onChange={setPercent} />
        </div>
        <FlatNumberField
          label={t`Percent`}
          testid="margin-adjust-percent-input"
          value={percentText ?? formatPercent(percent, 0)}
          clearable={false}
          allowNegative
          layout="inline"
          size="sm"
          density="compact"
          // [&>div]：inline 档 Field 下唯一的 div 就是井本体，稿把 % 小框圆角收到 rounded-control。
          className="[&>div]:rounded-control w-14 shrink-0"
          labelHidden
          suffix={<span className="text-muted-foreground text-label">%</span>}
          onBlur={() => {
            setPercentText(null);
          }}
          onChange={(next) => {
            if (!acceptsOrderSizePercentInput(next)) {
              return rejectEdit(t`Enter a whole number from 0 to 100`);
            }
            setPercentText(next);
            if (next !== "") setPercent(Number(next));
            return undefined;
          }}
        />
      </div>

      <div className="text-label flex items-center justify-between">
        <span className="text-muted-foreground">
          {tab === "add" ? (
            <Trans>Margin available to add</Trans>
          ) : (
            <Trans>Margin available to remove</Trans>
          )}
        </span>
        {/* eslint-disable-next-line no-restricted-syntax -- 「填入最大值」是内容宽文字。Button 最小档固定 h-6.5 与内距，会撑高这一行；不新造尺寸 */}
        <button
          type="button"
          data-testid="margin-adjust-max"
          className="text-foreground hover:text-primary"
          onClick={() => {
            setPercent(100);
          }}
        >
          {/* 可加 / 可减保证金是容量上限，点它就填满，方向必须向下 */}
          <Trans>
            {formatCapacityQuote(max)} {unit}
          </Trans>
        </button>
      </div>

      {fields.overMax && (
        <p className="text-short text-label" data-testid="margin-adjust-over-max">
          <Trans>Amount exceeds the maximum</Trans>
        </p>
      )}

      {/* 结果不明后票锁提交（可能已生效）：给出原因，只引导核实，不劝重试。 */}
      {action.reason?.kind === "action" && action.reason.reason === "awaitingConfirmation" && (
        <p className="text-warning text-label" data-testid="margin-adjust-unconfirmed">
          <Trans>
            We couldn&apos;t confirm this margin adjustment. Check the position&apos;s margin for
            the latest value.
          </Trans>
        </p>
      )}

      <DialogFooter>
        <Button
          type="button"
          variant="primary"
          data-testid="margin-adjust-submit"
          disabled={action.disabled}
          onClick={() => {
            void action.run().then((outcome) => {
              if (!outcome.ran) return;
              presenter.present(outcome.result);
              // 受理即关；未发出 / 被拒 / 结果不明留窗（处置归 account，壳不自判 status）。
              if (writeReceiptDisposition(outcome.result.status) === "close") onSubmitted();
            });
          }}
        >
          {action.isPending ? <Trans>Submitting…</Trans> : <Trans>Confirm</Trans>}
        </Button>
      </DialogFooter>
    </div>
  );
}
