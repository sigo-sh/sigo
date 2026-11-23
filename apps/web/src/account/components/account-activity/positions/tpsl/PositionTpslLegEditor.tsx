import { useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import type { PerpMarket, PositionTpslLegBinding, TpslAmountUnit } from "@sigla/perps";
import { positionTpslCorrectRoeInput } from "@sigla/perps/shell";
import { withThousands } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit/lib/utils";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent, FlatNumberField } from "@sigla/uikit/ui/flat";

import { PositionTpslDialogIcon } from "./PositionTpslDialogIcon";
import { POSITION_TPSL_FIELD_UNIT_CHIP_CLASS } from "./positionTpslFieldStyles";
import { POSITION_TPSL_ORDER_TYPE_LABEL } from "./positionTpslOrderTypeCopy";
import { PositionTpslOrderTypeSelect } from "./PositionTpslOrderTypeSelect";
import { PositionTpslPercentSlider } from "./PositionTpslPercentSlider";

function positive(raw: string): boolean {
  const value = new BigNumber(raw);
  return !value.isNaN() && value.isPositive();
}

/** «$» / «%» 单位下拉。 */
function PositionTpslUnitChip({
  kind,
  unit,
  onPick,
}: {
  readonly kind: "tp" | "sl";
  readonly unit: TpslAmountUnit;
  readonly onPick: (unit: TpslAmountUnit) => void;
}): JSX.Element {
  return (
    // modal={false}：嵌在 Dialog 内的下拉不能用 modal——modal 会往 body 挂全屏 dismiss 层，
    // 点弹窗空白处实为点该层(在 dialog DOM 外)→ 连 Dialog 一起 dismiss。非 modal 只关自己。
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        data-testid={`position-tpsl-${kind}-unit`}
        className={cn(POSITION_TPSL_FIELD_UNIT_CHIP_CLASS, "cursor-pointer outline-none")}
      >
        {unit === "%" ? "%" : "$"}
        <PositionTpslDialogIcon name="chevD" className="text-muted-foreground size-3.25 shrink-0" />
      </DropdownMenuTrigger>
      <FlatDropdownMenuContent align="end" className="w-max min-w-28">
        <DropdownMenuGroup>
          <DropdownMenuItem selected={unit === "$"} onSelect={() => onPick("$")}>
            {"$"}
          </DropdownMenuItem>
          <DropdownMenuItem selected={unit === "%"} onSelect={() => onPick("%")}>
            {"%"}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </FlatDropdownMenuContent>
    </DropdownMenu>
  );
}

export function PositionTpslLegEditor({
  kind,
  binding,
  market,
  markPrice,
  side,
}: {
  readonly kind: "tp" | "sl";
  /** 本腿视图 + 绑定动作（草稿状态 + 触发价⇄ROE⇄$ 换算全在 headless）。 */
  readonly binding: PositionTpslLegBinding;
  readonly market: PerpMarket;
  /** 当前 mark 价：合法性提示文案展示用（判定本身在 headless view.validity）。 */
  readonly markPrice: string | undefined;
  /** TP/SL 腿自身的 side（= 平仓方向）：触发价 / 限价回填按它对齐合法 tick（ADR-0134 门 2）。 */
  readonly side: "buy" | "sell";
}): JSX.Element {
  const { t } = useLingui();
  const {
    leg,
    unit,
    view,
    setUnit,
    setTriggerPrice,
    setAmount,
    setRoe,
    setOrderType,
    setLimitPrice,
  } = binding;
  // 聚焦期原始输入缓冲：amount 是从 triggerPrice 派生+格式化的只读值（«$» 恒 2 位），
  // 每次按键 round-trip 会把用户输入重算/舍入回来（«$» sub-tick 金额丢精度→输入被吃、无法编辑）。
  // 聚焦时显示用户原始串、不被派生值覆盖；失焦（或切单位）清空回落派生值。null = 未编辑。
  const [amountDraft, setAmountDraft] = useState<string | null>(null);

  const title = kind === "tp" ? "Take Profit" : "Stop Loss";
  const amountLabel = kind === "tp" ? t`Gain` : t`Loss`;
  const triggerInvalid =
    leg.triggerPrice !== "" &&
    (!positive(leg.triggerPrice) || !market.isValidPriceTick(leg.triggerPrice));
  const limitInvalid =
    leg.limitPrice !== "" &&
    (!positive(leg.limitPrice) || !market.isValidPriceTick(leg.limitPrice));
  // 估算文案里的触发价 = 会签掉的那个数：与输入框回填同一门（合法 tick 上恒等）。
  const triggerDisplay =
    leg.triggerPrice === ""
      ? "—"
      : `${withThousands(market.roundToValidTick(leg.triggerPrice, side))} USDC`;

  // 一条腿的完整视图模型（slider / amount 显示 / 估算文案 / 触发价合法性），headless 换算好。
  const { sliderValue, sliderMax, amountValue, estimate, validity } = view;

  // 复杂表达式提前计算，满足 Lingui <Trans> 内只用简单变量的约束。
  const orderTypeLabel = POSITION_TPSL_ORDER_TYPE_LABEL[leg.orderType].toLowerCase();
  const comparator = estimate?.comparator ?? "";
  const pnlText = estimate?.pnlText ?? "";
  const roeText = estimate?.roeText ?? "";
  // 符号 / 配色 / 「Est. profit｜loss」标签随**实际**盈亏走、不按 kind——锁利 SL 显盈、减亏 TP 显亏。
  const pnlIsGain = estimate?.isGain ?? true;
  const pnlTone = pnlIsGain ? "text-long" : "text-short";
  const estLabel = pnlIsGain ? "Est. profit" : "Est. loss";
  const markDisplay =
    markPrice !== undefined
      ? market.formatOfficialPriceFormattedForDisplay(markPrice, markPrice)
      : "";

  return (
    <div className="mb-1">
      <div className="mb-2 flex items-center">
        <PositionTpslOrderTypeSelect kind={kind} value={leg.orderType} onChange={setOrderType} />
      </div>

      <div className="mb-3 grid gap-3">
        <div
          className={cn(
            "grid gap-2",
            leg.orderType === "limit" ? "grid-cols-[1.2fr_0.8fr]" : "grid-cols-[1.7fr_1fr]",
          )}
        >
          <FlatNumberField
            label={t`Trigger Price`}
            className="gap-0"
            layout="inline"
            size="md"
            testid={`position-tpsl-${kind}-trigger`}
            value={leg.triggerPrice}
            invalid={triggerInvalid}
            clearable={false}
            onChange={setTriggerPrice}
            correct={(v) => market.roundToValidTick(v, side)}
            display={(v) => market.roundToValidTick(v, side)}
          />
          <FlatNumberField
            label={amountLabel}
            // 稿：Gain / Loss 标签按腿着色（井内 label 默认 muted，这里压过去）。
            className={cn(
              "gap-0",
              kind === "tp"
                ? "[&_[data-slot=field-label]]:text-long"
                : "[&_[data-slot=field-label]]:text-short",
            )}
            layout="inline"
            size="md"
            density="unit"
            testid={`position-tpsl-${kind}-roe`}
            value={amountDraft ?? amountValue}
            clearable={false}
            onFocus={() => {
              // 进入编辑：以当前派生值作缓冲起点，之后显示用户原始串。
              setAmountDraft(amountValue);
            }}
            onBlur={() => {
              // 退出编辑：丢缓冲，回落 triggerPrice 派生的规范显示值。
              setAmountDraft(null);
            }}
            onChange={(next) => {
              setAmountDraft(next);
              setAmount(next);
            }}
            {...(kind === "sl"
              ? {
                  prefix: (
                    <span className="text-muted-foreground text-label font-normal">{"−"}</span>
                  ),
                }
              : {})}
            {...(unit === "%" ? { correct: positionTpslCorrectRoeInput } : {})}
            suffix={<PositionTpslUnitChip kind={kind} unit={unit} onPick={setUnit} />}
          />
        </div>

        {leg.orderType === "limit" && (
          <FlatNumberField
            label={t`Limit Price`}
            className="gap-0"
            layout="inline"
            size="md"
            testid={`position-tpsl-${kind}-limit`}
            value={leg.limitPrice}
            invalid={limitInvalid}
            clearable={false}
            onChange={setLimitPrice}
            correct={(v) => market.roundToValidTick(v, side)}
            display={(v) => market.roundToValidTick(v, side)}
            suffix={
              <span className="text-muted-foreground text-label">
                <Trans>USDC</Trans>
              </span>
            }
          />
        )}

        <PositionTpslPercentSlider
          ariaLabel={`${title} ROE percent`}
          testid={`position-tpsl-${kind}-roe-slider`}
          value={sliderValue}
          max={sliderMax}
          trackStep={50}
          onChange={setRoe}
        />
      </div>

      {validity ? (
        <div className="text-label m-0 leading-4">
          <p
            data-testid={`position-tpsl-${kind}-validity`}
            className="text-warning m-0 font-normal"
          >
            {validity.needAbove ? (
              <Trans>
                Trigger price must be above the current price <span>{markDisplay} USDC</span>, or it
                triggers immediately.
              </Trans>
            ) : (
              <Trans>
                Trigger price must be below the current price <span>{markDisplay} USDC</span>, or it
                triggers immediately.
              </Trans>
            )}
          </p>
          <p className="text-muted-foreground m-0 mt-0.5">
            <Trans>To close now, use market close instead.</Trans>
          </p>
        </div>
      ) : leg.enabled && estimate ? (
        <p className="text-muted-foreground text-label m-0 leading-4">
          <Trans>
            When Mark Price {comparator} <span className="text-foreground">{triggerDisplay}</span>,
            a {orderTypeLabel} close triggers. {estLabel}{" "}
            <span className={pnlTone}>
              {pnlText} USDC ({roeText})
            </span>
          </Trans>
        </p>
      ) : null}
    </div>
  );
}
