/**
 * SpotSizeInput —— 数量输入：NumberField + dropdown 切换 orderBasis（quote / base coin）+ RatioSlider。
 *
 * 口径菜单与 perps `OrderBasisInput` 同形（Unit Preference 眉题 + radio 行 = 标题 + 一句说明），
 * 顺序对齐官方 quote → base（SIGLA-1110）。现货无保证金，只有两档（ADR-0117）。
 */
import { useState, type JSX, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import { formatInputQuote } from "@sigla/shared-kernel";
import {
  useSpotOrderTicketSelection,
  type SpotMarket,
  type SpotOrderTicketFields,
} from "@sigla/spot";
import { FIELD_SUFFIX_TRIGGER_CLASS } from "@sigla/uikit/lib/field-shell";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { cn } from "@sigla/uikit/lib/utils";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent, FlatNumberField } from "@sigla/uikit/ui/flat";
import { NumberField } from "@sigla/uikit/ui/number-field";
import { RatioSlider } from "@sigla/widgets";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { useSpotOrderTicketContext } from "../SpotOrderTicketContext";
import { useSpotOrderSizeUnit } from "../useSpotOrderSizeUnit";

type SpotOrderBasis = SpotOrderTicketFields["orderBasis"];

export function SpotSizeInput({
  market,
  error,
  effectiveSize,
}: {
  market: SpotMarket;
  /** 内核发布的数量字段反馈文案（已过提交尝试门控）。 */
  error: string | undefined;
  /** 按金额输入时折算出的实际下单 base size（整数手截断后），用于展示「≈ N 币」。 */
  effectiveSize: string | null;
}): JSX.Element {
  const { t } = useLingui();
  const { ticket } = useSpotOrderTicketContext();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    orderBasis: fields.orderBasis,
    sizeInput: fields.sizeInput,
    sizePresetDisabled: fields.sizePresetDisabled,
    valueInput: fields.valueInput,
    sizeRatio: fields.sizeRatio,
  }));
  const { orderBasis, sizeInput, valueInput, sizeRatio } = fields;
  const { sizePresetDisabled } = fields;
  const { selectSizeUnit } = useSpotOrderSizeUnit();
  const [editingPercent, setEditingPercent] = useState<string>();
  const sizeRef = useOrderFieldFocusRef("size");

  const isSize = orderBasis === "size";
  const value = isSize ? sizeInput : valueInput;
  // 计价币取 market 真实 quote（USDH / USDT0 对不硬编码 USDC）
  const quote = market.quoteDisplayName;
  const coin = market.baseDisplayName;
  const unit = isSize ? coin : quote;

  const options: ReadonlyArray<{
    readonly basis: SpotOrderBasis;
    readonly title: string;
    readonly description: ReactNode;
  }> = [
    {
      basis: "value",
      title: quote,
      description: <Trans>Enter and display the order value in {quote}.</Trans>,
    },
    {
      basis: "size",
      title: coin,
      description: <Trans>Enter and display the order amount in {coin}.</Trans>,
    },
  ];

  return (
    <div className="flex flex-col gap-1.5">
      {/* 稿 09-29：同 perp 数量井——label 住井内左侧、值右对齐 */}
      <FlatNumberField
        parse="strict-decimal"
        layout="inline"
        size="md"
        label={t({ message: "Size", context: "order-quantity" })}
        testid="spot-size-input"
        inputRef={sizeRef}
        value={value}
        error={error}
        onChange={(v) =>
          ticket.dispatch({ type: "enterSize", value: v }).status === "accepted"
            ? undefined
            : rejectEdit()
        }
        correct={(v) => (isSize ? market.formatSize(v) : formatInputQuote(v))}
        display={(v) => (isSize ? market.formatSize(v) : formatInputQuote(v))}
        suffix={
          <DropdownMenu>
            {/* 稿 10-04：同 perp 单位触发器——24 高、字与 13px muted chevron 间距 3 */}
            <DropdownMenuTrigger
              data-testid="spot-basis-select"
              className={cn(
                FIELD_SUFFIX_TRIGGER_CLASS,
                "group text-label h-6 cursor-pointer justify-end gap-0.75 font-normal",
              )}
            >
              <span>{unit}</span>
              <ChevronDown
                className="text-muted-foreground size-3.25 shrink-0 transition-transform group-data-[state=open]:rotate-180"
                aria-hidden="true"
              />
            </DropdownMenuTrigger>
            {/* 浮层宽度约束同 perps：说明句折行，封顶 264 */}
            <FlatDropdownMenuContent align="end" className="max-w-66 min-w-30">
              <DropdownMenuGroup className="flex flex-col gap-0.5">
                <DropdownMenuLabel>
                  <Trans>Unit Preference</Trans>
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={orderBasis}
                  className="flex flex-col gap-0.5"
                  onValueChange={(next) => {
                    const option = options.find((o) => o.basis === next);
                    if (option) selectSizeUnit(option.basis === "size" ? "base" : "quote");
                  }}
                >
                  {options.map((option) => (
                    <DropdownMenuRadioItem
                      key={option.basis}
                      value={option.basis}
                      data-testid={`spot-basis-${option.basis}`}
                      className="items-start"
                    >
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-label leading-4 font-normal">{option.title}</span>
                        <span className="text-muted-foreground text-label leading-4 font-normal">
                          {option.description}
                        </span>
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </FlatDropdownMenuContent>
          </DropdownMenu>
        }
      />
      {!isSize && effectiveSize && (
        <div className="text-muted-foreground text-label">
          ≈ {effectiveSize} {market.baseDisplayName}
        </div>
      )}
      {/* 稿：滑块与 % 小框同行居中（gap 10 / 框 46×26），与输入框间距 6 */}
      <div className="flex items-center gap-2.5 px-1">
        <div className="min-w-0 flex-1">
          <RatioSlider
            value={sizeRatio}
            disabled={sizePresetDisabled}
            onChange={(v) => {
              ticket.dispatch({ type: "applySizeRatio", ratio: v });
            }}
          />
        </div>
        <NumberField
          parse="strict-decimal"
          label={t`Percent`}
          testid="spot-size-percent-input"
          value={editingPercent ?? String(sizeRatio)}
          clearable={false}
          disabled={sizePresetDisabled}
          layout="inline"
          size="sm"
          density="compact"
          className="w-14 shrink-0"
          labelHidden
          suffix={<span className="text-muted-foreground text-label">%</span>}
          onFocus={() => setEditingPercent(String(sizeRatio))}
          onBlur={() => setEditingPercent(undefined)}
          onChange={(next) => {
            if (!(next === "" || /^(?:\d|[1-9]\d|100)$/.test(next))) {
              return rejectEdit(t`Enter a whole number from 0 to 100`);
            }
            setEditingPercent(next);
            // % 只是数量的视图（ADR-0103）：清空即清空当前 basis 的数量输入，对齐官方（SIGLA-1108）
            ticket.dispatch(
              next === ""
                ? { type: "enterSize", value: "" }
                : { type: "applySizeRatio", ratio: Number(next) },
            );
            return undefined;
          }}
        />
      </div>
    </div>
  );
}
