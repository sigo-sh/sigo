import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { FlatSelectContent, FlatSelectTrigger } from "@sigla/uikit/ui/flat";
import { Select, SelectItem, SelectValue } from "@sigla/uikit/ui/select";

import type {
  MarketConfig,
  OrderBookGroupingControl,
  OrderBookSizeUnit,
  OrderBookVariant,
} from "../types";

export interface OrderBookHeaderProps {
  readonly market: MarketConfig;
  readonly grouping: OrderBookGroupingControl;
  readonly sizeUnit: OrderBookSizeUnit;
  readonly onSizeUnitChange: (unit: OrderBookSizeUnit) => void;
  readonly variant?: OrderBookVariant | undefined;
}

export function OrderBookHeader({
  market,
  grouping,
  sizeUnit,
  onSizeUnitChange,
  variant = "stack",
}: OrderBookHeaderProps): JSX.Element {
  // HIP-3 抵押币符号解析不到（SIGLA-595）→ 不给切 quote 单位：单位选择器退化为只显示 base 币。
  const supportsQuoteUnit = market.supportsQuoteUnit !== false;
  const baseUnit = market.baseUnitLabel ?? market.baseCoin;
  const isBaseUnit = sizeUnit === "base";
  const totalLabel =
    isBaseUnit && market.baseUnitLabel !== undefined ? (
      <Trans context="order-book-total">Total</Trans>
    ) : (
      <Trans>Total ({isBaseUnit ? market.baseCoin : market.quoteCoin})</Trans>
    );
  return (
    <div className="flex flex-col gap-1 px-2 pt-2" data-testid="order-book-header">
      <div className="flex items-center justify-between gap-2">
        <Select
          value={grouping.selectedOptionId ?? ""}
          disabled={grouping.disabled || grouping.options.length < 2}
          onValueChange={grouping.onSelect}
        >
          {/* 稿（09-29）：两个下拉各向外扩 8px，选中值与下方 Price / Total 列文字对齐；
              稿 Trade.dc.html:375/383 触发器宽随内容（flex:0 0 auto），w-auto 压掉底座 w-full，不占满整行 */}
          <FlatSelectTrigger data-testid="grouping-select" size="sm" className="-ml-2 w-auto">
            <SelectValue placeholder="—" />
          </FlatSelectTrigger>
          <FlatSelectContent>
            {grouping.options.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.label}
              </SelectItem>
            ))}
          </FlatSelectContent>
        </Select>
        {supportsQuoteUnit ? (
          <Select
            value={sizeUnit}
            onValueChange={(v) => {
              onSizeUnitChange(v as OrderBookSizeUnit);
            }}
          >
            <FlatSelectTrigger data-testid="unit-select" size="sm" className="-mr-2 w-auto">
              <SelectValue />
            </FlatSelectTrigger>
            <FlatSelectContent>
              <SelectItem value="quote">{market.quoteCoin}</SelectItem>
              <SelectItem value="base">{baseUnit}</SelectItem>
            </FlatSelectContent>
          </Select>
        ) : (
          // HIP-3 降级：unit 选择器隐藏，只显示 base 币（不臆造 quote 符号，SIGLA-595）。
          <span data-testid="unit-base-only" className="text-label px-2">
            {baseUnit}
          </span>
        )}
      </div>
      {/* truncate 是高度契约的一部分：ORDER_BOOK_HEADER_HEIGHT 按单行列头量的，
          长译文（如 vi-VN 的 Khối lượng）一换行就把档位区挤掉一行。 */}
      {variant === "sideBySide" ? (
        <div className="text-muted-foreground text-label grid grid-cols-4 gap-2 py-1 leading-4">
          <span className="truncate">{totalLabel}</span>
          <span className="truncate text-right">
            <Trans>Price</Trans>
          </span>
          <span className="truncate">
            <Trans>Price</Trans>
          </span>
          <span className="truncate text-right">{totalLabel}</span>
        </div>
      ) : (
        <div className="text-muted-foreground text-label grid grid-cols-[20%_40%_40%] py-1 leading-4">
          <span className="truncate">
            <Trans>Price</Trans>
          </span>
          <span className="truncate text-right">
            {isBaseUnit && market.baseUnitLabel !== undefined ? (
              market.baseUnitLabel
            ) : (
              <Trans>Size ({isBaseUnit ? market.baseCoin : market.quoteCoin})</Trans>
            )}
          </span>
          <span className="truncate text-right">{totalLabel}</span>
        </div>
      )}
    </div>
  );
}
