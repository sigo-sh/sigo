/**
 * TrailingStopCloseDialog —— 持仓行「Trailing」平仓弹窗（官方 `Set Trailing Stop`，SIGLA-541；标题按 jojo 稿
 * 「Trailing Stop Close」）。
 *
 * 内容对齐官方实测形态（`.scratch/hl-trailing-stop/FINDINGS.md` §5「Positions 行内」）：
 * 只读头（Market / Position / Entry / Mark / Liq）+ Retracement（`%` / `USDC` 双档，`%` 档带
 * 5% / 10% 快捷值）+ Size（预填满仓、可调、带 % 滑杆）+ 可选 Activation Price + `Confirm`。
 *
 * 🔴 **没有 Reduce Only 勾选框**——reduce-only 由入口隐含（wire 恒 `reduceOnly: true`），
 * 方向由持仓派生（多仓 → 卖出平 / 空仓 → 买入平）。这两条都在内核平仓票
 * （`usePositionCloseAction` trailing 模式）里，本层不重复实现；用的是与下单面**同一条** trailing 能力。
 */
import { useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  usePositionCloseAction,
  type PerpMarket,
  type Position,
  type TrailingRetracementUnit,
} from "@sigla/perps";
import {
  // 名字即 Trans 的占位符名（msgid 内 `{MIN_NOTIONAL_USDC}`），改名会换 msgid。
  MIN_NOTIONAL_USDC,
  resolveTrailingRetracement,
} from "@sigla/perps/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent, FlatNumberField } from "@sigla/uikit/ui/flat";

import { PositionDialogHeader } from "../../../position-actions/PositionDialogHeader";
import { useOrderReceiptPresenter } from "../../useOrderReceiptPresenter";
import { useWriteSurfaceLifecycle } from "../../useWriteSurfaceLifecycle";
import { WriteSurfaceNotice } from "../../WriteSurfaceNotice";
import { ClosePercentageInput } from "./ClosePercentageInput";
import { TrailingCloseActivationField } from "./TrailingCloseActivationField";
import { TrailingCloseRetracementField } from "./TrailingCloseRetracementField";

const DASH = "—";
/** 官方「无强平价」占位：`liquidationPrice == null` 是确定答案（非加载中），与 `—`（加载 / 未知）语义不同。 */
const NOT_AVAILABLE = "N/A";

interface TrailingStopCloseDialogProps {
  /** 待挂追踪止损的持仓；null 即关闭。 */
  readonly position: Position | null;
  readonly market: PerpMarket | null;
  /** 标记价（只读头展示 + 部分平仓最小名义额判据）。 */
  readonly markPx: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
}

export function TrailingStopCloseDialog({
  position,
  market,
  markPx,
  onOpenChange,
}: TrailingStopCloseDialogProps): JSX.Element {
  const open = position !== null && market !== null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlatDialogContent
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="trailing-close-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Trailing Stop Close</Trans>
          </DialogTitle>
          {position !== null && market !== null && (
            <PositionDialogHeader position={position} market={market} />
          )}
        </DialogHeader>
        {position !== null && market !== null && (
          <TrailingStopCloseBody
            key={position.coin}
            position={position}
            market={market}
            markPx={markPx}
            onClose={() => {
              onOpenChange(false);
            }}
          />
        )}
      </FlatDialogContent>
    </Dialog>
  );
}

/** 只读头：官方弹窗顶部的持仓事实（Market 由 PositionDialogHeader 那行承载）。视觉走 TP/SL 弹窗的 stat 格（label 上 / 值下）。 */
function TrailingCloseFacts({
  position,
  market,
  markPx,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly markPx: string | undefined;
}): JSX.Element {
  // 权威单值各自以自身为参考价（PerpMarket JSDoc 门），不借道 mark/mid——否则强平价与 mark
  // 量级不同时会被舍到 mark 的位数、丢有效位（SIGLA-1306）。
  const rows: ReadonlyArray<{ key: string; label: JSX.Element; value: string }> = [
    {
      key: "position",
      label: <Trans>Position</Trans>,
      value: `${market.formatSizeForDisplay(position.absSize)} ${position.coin}`,
    },
    {
      key: "entry",
      label: <Trans>Entry Price</Trans>,
      value: market.formatOfficialPriceFormattedForDisplay(
        position.entryPrice,
        position.entryPrice,
      ),
    },
    {
      key: "mark",
      label: <Trans>Mark Price</Trans>,
      value: markPx ? market.formatOfficialPriceFormattedForDisplay(markPx, markPx) : DASH,
    },
    {
      key: "liq",
      label: <Trans>Liquidation Price</Trans>,
      value: position.liquidationPrice
        ? market.formatOfficialPriceFormattedForDisplay(
            position.liquidationPrice,
            position.liquidationPrice,
          )
        : NOT_AVAILABLE,
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
      {rows.map((row) => (
        <div key={row.key} className="flex min-w-0 flex-col gap-1">
          <span className="text-muted-foreground text-label">{row.label}</span>
          <span
            className="text-foreground text-label truncate"
            data-testid={`trailing-close-${row.key}`}
          >
            {row.value}
          </span>
        </div>
      ))}
    </div>
  );
}

function TrailingStopCloseBody({
  position,
  market,
  markPx,
  onClose,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly markPx: string | undefined;
  /** 写确认面关闭：门挡下（run() 已开门 UI）/ 受理 / 我已核实（ADR-0204）。 */
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useLingui();
  const [retracement, setRetracement] = useState("");
  const [retracementUnit, setRetracementUnit] = useState<TrailingRetracementUnit>("percent");
  const [activationEnabled, setActivationEnabled] = useState(false);
  const [activationPrice, setActivationPrice] = useState("");

  const resolvedRetracement = resolveTrailingRetracement({
    value: retracement,
    unit: retracementUnit,
  });
  const retracementInvalid = retracement !== "" && resolvedRetracement === null;
  const activationInvalid =
    activationEnabled && activationPrice !== "" && !market.isValidPriceTick(activationPrice);

  // 与市价 / 限价平仓弹窗同一张票：触发后是市价平仓、成交价未知，min-notional 用 mark 作近似成交价。
  // 回撤 / 激活价只经 `trailing` 走一条路（票内据它同时出裁决与命令），壳不重复表达一遍。
  const ticket = usePositionCloseAction({
    position,
    market,
    mode: "trailing",
    mark: markPx,
    trailing: { retracement, retracementUnit, activationEnabled, activationPrice },
  });
  const { fields, dispatch, action: closeAction } = ticket;
  // 回执由内核分类，壳只呈现（ADR-0187）；loading 文案对齐官方 trailing.stop.order.submitted。
  const presenter = useOrderReceiptPresenter({
    phase: ticket.submissionPhase,
    loading: t`Trailing stop order submitted`,
  });
  // 回执处置（关窗 / 留窗 / verify 锁）与门挡下提示归写确认面生命周期（ADR-0204）。
  const lifecycle = useWriteSurfaceLifecycle({
    phase: ticket.submissionPhase,
    close: onClose,
    unresolved: closeAction.unresolved,
  });
  const { belowMinNotional } = fields;
  // 官方底部解释句未填回撤时以 `--` 占位；填了则带单位回显。
  const retracementLabel =
    retracement === ""
      ? "--"
      : retracementUnit === "percent"
        ? `${retracement}%`
        : `${retracement} USDC`;

  return (
    <div className="text-label flex flex-col gap-4">
      <p
        className="text-muted-foreground text-label leading-4"
        data-testid="trailing-close-description"
      >
        <Trans>This will close the position once the price retraces by the amount set.</Trans>
      </p>

      <TrailingCloseFacts position={position} market={market} markPx={markPx} />

      <TrailingCloseRetracementField
        value={retracement}
        unit={retracementUnit}
        // 与下单面同一句（`orderDraftIssueMessages` 的 `invalidTrailingRetracement`）：兄弟面禁互引
        // 拿不到那份 map，但 msgid 逐字对齐即同一条 catalog 条目，译者只译一次。
        error={
          retracementInvalid
            ? t`Enter a positive retracement with at most 4 decimal places`
            : undefined
        }
        onValueChange={setRetracement}
        onUnitChange={setRetracementUnit}
      />

      <FlatNumberField
        label={t`Close Size`}
        layout="inline"
        size="md"
        testid="trailing-close-size-input"
        value={fields.sizeText}
        onChange={(raw) => dispatch({ type: "editSize", raw })}
        correct={(v) => market.formatSize(v)}
        suffix={<span className="text-muted-foreground text-label">{position.coin}</span>}
      />

      <ClosePercentageInput ticket={ticket} testId="trailing-close-percent-input" />

      <TrailingCloseActivationField
        enabled={activationEnabled}
        price={activationPrice}
        error={activationInvalid ? t`Enter a valid activation price` : undefined}
        onEnabledChange={(enabled) => {
          setActivationEnabled(enabled);
          if (!enabled) setActivationPrice("");
        }}
        // 键入期接纳门：非法键入串不进 state（受控框保持上一个合法串）；红框 / 提交门不变
        onPriceChange={(raw) => {
          if (market.acceptsPriceInput(raw)) setActivationPrice(raw);
        }}
      />

      {belowMinNotional && (
        <p className="text-short text-label" data-testid="trailing-close-min-notional">
          <Trans>Minimum order value is {MIN_NOTIONAL_USDC} USDC. Increase close size.</Trans>
        </p>
      )}

      <p
        className="text-muted-foreground text-label leading-4"
        data-testid="trailing-close-explainer"
      >
        <Trans>
          When the mark price retraces by {retracementLabel} from the best price recorded since
          activation, a Stop Market Order will be placed to close the position.
        </Trans>
      </p>

      <WriteSurfaceNotice
        state={lifecycle.state}
        testIdPrefix="trailing-close"
        onVerified={lifecycle.markVerified}
        onClose={lifecycle.dismiss}
      />

      <DialogFooter>
        <Button
          type="button"
          variant="primary"
          data-testid="trailing-close-submit"
          disabled={closeAction.disabled || lifecycle.isLocked}
          onClick={() => {
            void lifecycle.run(closeAction, { present: presenter.present });
          }}
        >
          {closeAction.isPending ? (
            <Trans>Placing…</Trans>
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
