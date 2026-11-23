/**
 * `OrderBasisInput` —— 数量输入：NumberField + 计价口径下拉（size / value / margin）+ 0-100% 滑块。
 * size 非法 lot 在输入接纳阶段拒绝；value/margin 失焦走 kernel 的 `formatInputQuote`（ADR-0132）。
 * 手填量是唯一真值；滑块由输入量派生，拖动时写回当前 basis 输入框。
 *
 * 口径菜单：radio 行 = 标题 + 一句说明（`pc/order-form.jsx` Unit Preference）；浮层按 jojo 稿
 * （Trade.dc.html:527-536）贴触发器右对齐、最小宽 120，选中走 uikit 行尾对勾。
 * margin 档只活在 ticket 草稿、不进持久化偏好——规则与 mobile `OrderUnitSheet` 同一套，见 `usePerpsOrderSizeUnit`。
 */
import { useState, type JSX, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import { useOrderTicketSelection, type OrderBasis, type PerpMarket } from "@sigla/perps";
import { acceptsOrderSizePercentInput } from "@sigla/perps/shell";
import { formatInputQuote } from "@sigla/shared-kernel";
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
import { RatioSlider } from "@sigla/widgets";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";
import { usePerpsOrderSizeUnit } from "../../usePerpsOrderSizeUnit";
import { ORDER_FIELD_ERROR_CLASS } from "../orderFieldErrorClass";

const BASIS_TEST_IDS: Record<OrderBasis, string> = {
  size: "basis-size",
  value: "basis-value",
  margin: "basis-margin",
};

export function OrderBasisInput({
  market,
  error,
}: {
  market: PerpMarket;
  error?: string | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const { ticket } = usePerpsOrderTicketContext();
  const sizeRef = useOrderFieldFocusRef("size");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    leverage: view.fields.leverage,
    marginInput: view.fields.marginInput,
    orderBasis: view.fields.orderBasis,
    sizeInput: view.fields.sizeInput,
    sizePresetDisabled: view.fields.sizePresetDisabled,
    sizeRatio: view.fields.sizeRatio,
    valueInput: view.fields.valueInput,
  }));
  const { leverage, orderBasis, sizeInput, valueInput, marginInput, sizeRatio } = fields;
  const { sizePresetDisabled } = fields;
  const { selectOrderBasis } = usePerpsOrderSizeUnit();
  const [editingPercent, setEditingPercent] = useState<string>();

  const isSize = orderBasis === "size";
  const value = isSize ? sizeInput : orderBasis === "value" ? valueInput : marginInput;
  const coin = market.coin;

  // Radix 不发布同值 0；结束交互时读新快照，补上旧输入的清空意图。
  const commitZeroRatio = () => {
    if (sizePresetDisabled) return;
    const current = ticket.display.getSnapshot().fields;
    const input =
      current.orderBasis === "size"
        ? current.sizeInput
        : current.orderBasis === "value"
          ? current.valueInput
          : current.marginInput;
    if (current.sizeRatio === 0 && input !== "") {
      ticket.dispatch({ type: "applySizeRatio", ratio: 0 });
    }
  };

  const options: ReadonlyArray<{
    readonly basis: OrderBasis;
    readonly title: ReactNode;
    readonly description: ReactNode;
  }> = [
    {
      basis: "value",
      title: "USDC",
      description: <Trans>Enter and display the order value in USDC.</Trans>,
    },
    {
      basis: "size",
      title: coin,
      description: <Trans>Enter and display the order amount in {coin}.</Trans>,
    },
    {
      basis: "margin",
      title: <Trans>USDC · Initial Margin</Trans>,
      description: (
        <Trans>Enter the margin to commit. Order size = margin × {leverage}x leverage.</Trans>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-1.5">
      <FlatNumberField
        parse="strict-decimal"
        layout="inline"
        size="md"
        label={t({ message: "Size", context: "order-quantity" })}
        testid="size-input"
        inputRef={sizeRef}
        value={value}
        error={error}
        className={ORDER_FIELD_ERROR_CLASS}
        clearable={false}
        onChange={(v) =>
          ticket.dispatch({ type: "enterSize", value: v }).status === "accepted"
            ? undefined
            : rejectEdit()
        }
        {...(!isSize ? { correct: (v: string) => formatInputQuote(v) } : {})}
        display={(v) => (isSize ? market.formatSizeForInput(v) : formatInputQuote(v))}
        suffix={
          <DropdownMenu>
            <DropdownMenuTrigger
              data-testid="basis-select"
              // 稿:522：触发器 24 高、12px / 400、字与 chevron 间距 3
              className={cn(
                FIELD_SUFFIX_TRIGGER_CLASS,
                "group text-label h-6 cursor-pointer justify-end gap-0.75 font-normal",
              )}
            >
              {isSize ? coin : orderBasis === "margin" ? <Trans>Margin</Trans> : "USDC"}
              <ChevronDown
                className="text-muted-foreground size-3.25 shrink-0 transition-transform group-data-[state=open]:rotate-180"
                aria-hidden="true"
              />
            </DropdownMenuTrigger>
            {/* 稿 min-w 120；现网保留的说明句要折行，封顶与 TIF 菜单同宽（264），否则按最长一句撑到 ~400 */}
            <FlatDropdownMenuContent align="end" className="max-w-66 min-w-30">
              <DropdownMenuGroup className="flex flex-col gap-0.5">
                {/* 眉题与每项说明是现网的，保留（稿只要求去圆点）；排版随 flat 档 12px / 400 */}
                <DropdownMenuLabel>
                  <Trans>Unit Preference</Trans>
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={orderBasis}
                  className="flex flex-col gap-0.5"
                  onValueChange={(next) => {
                    const option = options.find((o) => o.basis === next);
                    if (option) selectOrderBasis(option.basis);
                  }}
                >
                  {options.map((option) => (
                    <DropdownMenuRadioItem
                      key={option.basis}
                      value={option.basis}
                      data-testid={BASIS_TEST_IDS[option.basis]}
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

      {/* 稿：滑块与 % 小框同行居中（gap 10 / 框 46×26），与输入框间距 6 */}
      <div className="flex items-center gap-2.5 px-1">
        <div
          className="min-w-0 flex-1"
          onPointerUp={(event) => {
            if (event.button === 0 && event.isPrimary) commitZeroRatio();
          }}
          onKeyUpCapture={(event) => {
            if (["Home", "ArrowLeft", "ArrowDown", "PageDown"].includes(event.key)) {
              commitZeroRatio();
            }
          }}
        >
          <RatioSlider
            value={sizeRatio}
            disabled={sizePresetDisabled}
            onChange={(v) => {
              ticket.dispatch({ type: "applySizeRatio", ratio: v });
            }}
          />
        </div>
        <FlatNumberField
          parse="strict-decimal"
          label={t`Percent`}
          testid="size-percent-input"
          value={editingPercent ?? String(sizeRatio)}
          clearable={false}
          disabled={sizePresetDisabled}
          layout="inline"
          size="sm"
          density="compact"
          // jojo 稿：% 小框圆角走 --radius-md（井是 Field 根下唯一的 div 直系子，sm 档自带 7px 由此压掉）
          className="[&>div]:rounded-control w-14 shrink-0"
          labelHidden
          suffix={<span className="text-muted-foreground text-label">%</span>}
          onFocus={() => setEditingPercent(String(sizeRatio))}
          onBlur={() => setEditingPercent(undefined)}
          onChange={(next) => {
            if (!acceptsOrderSizePercentInput(next)) {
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
