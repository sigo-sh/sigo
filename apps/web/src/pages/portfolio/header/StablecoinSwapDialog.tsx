/**
 * StablecoinSwapDialog —— Portfolio 顶栏「Swap Stablecoins」弹窗（SIGLA-1013）。
 *
 * 版式照稿 web-portfolio Swap（SIGLA-1783）：You pay / You receive 两口金额井 + 换向钮 + 预设 chips +
 * summary + 注记 + CTA；Buy 排除已选 Sell。滑点是协议常量（1% 封顶），稿的滑点档位不画。候选 / 下单参数 / 估算 / 提交与回执分类
 * 全在 `@sigla/spot` 的 `useStablecoinSwap`（ADR-0311）；本组件只把回执落到 toast + 内联反馈，并按
 * `writeReceiptDisposition` 关 / 留窗：受理关；未发出 / 被拒留窗可改；结果不明留窗且提交已锁，只给核实提示。
 * 与 Deposit 内的 USDT 兑换分支（SIGLA-879）互相独立。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ArrowDownUp } from "lucide-react";

import { useMasterAddress } from "@sigla/account";
import { writeReceiptDisposition, writeReceiptDispositionOf } from "@sigla/account/shell";
import { useUserFees } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useStablecoinSwap, type StablecoinSwapTokenOption } from "@sigla/spot";
import { cn } from "@sigla/uikit";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { AssetAvatar } from "@sigla/uikit/ui/asset-avatar";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";
import { InputGroup, InputGroupInput } from "@sigla/uikit/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@sigla/uikit/ui/select";

import { useReceiptToastPresenter } from "@/account/components/account-activity/useOrderReceiptPresenter";
import {
  fundingAmountPresets,
  FundingCta,
  FundingNote,
  FundingPresetChips,
  FundingSummary,
} from "@/pages/funding";
import { useAmountAdmissionGate } from "@/pages/numericAdmissionGate";

import {
  formatStablecoinSwapFeedback,
  formatSwapQuantity,
  swapBlockerMessage,
} from "./stablecoinSwapText";

function swapCtaText(i18n: I18n, amount: string, symbol: string): string {
  return i18n._(msg`Swap ${amount} ${symbol}`);
}

const WELL_CLASS = "bg-fill-2 border-input-well-edge rounded-container border";

/** 稿的圆角 pill 币种选择器（头像 + 符号），嵌在金额井右侧。 */
function TokenPill({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: StablecoinSwapTokenOption | undefined;
  readonly options: readonly StablecoinSwapTokenOption[];
  readonly disabled: boolean;
  readonly onChange: (tokenIndex: number) => void;
}) {
  return (
    <Select
      value={value === undefined ? "" : String(value.tokenIndex)}
      disabled={disabled}
      onValueChange={(next) => {
        const option = options.find((token) => String(token.tokenIndex) === next);
        if (option !== undefined) onChange(option.tokenIndex);
      }}
    >
      <SelectTrigger
        aria-label={label}
        className="bg-fill-2 h-auto w-auto shrink-0 gap-1 rounded-full border-0 py-1 pr-2 pl-1 shadow-none"
      >
        <span className="flex items-center gap-1.5">
          {value !== undefined && <AssetAvatar symbol={value.label} size={24} />}
          <span className="text-body leading-5 font-semibold">{value?.label}</span>
        </span>
      </SelectTrigger>
      <SelectContent align="end" disableMobileSheet>
        {options.map((option) => (
          <SelectItem
            key={option.tokenIndex}
            value={String(option.tokenIndex)}
            className="h-auto py-2"
          >
            <span className="flex min-w-32 items-center gap-2">
              <AssetAvatar symbol={option.label} size={24} />
              <span className="text-label font-bold">{option.label}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function StablecoinSwapDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const address = useMasterAddress();
  const fees = useUserFees(address, ACTIVE_MARKET_DATA_DEMAND).data;
  const swap = useStablecoinSwap({
    address,
    takerFeeRate: fees?.spotTakerRate,
    demand: ACTIVE_MARKET_DATA_DEMAND,
  });
  const { sell, buy, quote, action } = swap;
  const presenter = useReceiptToastPresenter(
    { phase: action.isPending ? "confirming" : null, loading: t`Swapping…` },
    formatStablecoinSwapFeedback,
  );
  const { guardChange, announcement } = useAmountAdmissionGate(
    swap.amountDecimals,
    t`Invalid value`,
  );

  const sellLabel = sell?.label ?? "";
  const buyLabel = buy?.label ?? "";
  const blockerMessage = swapBlockerMessage(
    quote.blocker,
    sellLabel,
    swap.quoteLabel ?? "",
    swap.minQuoteValue,
    i18n,
  );
  const lastReceipt = swap.lastReceipt;
  const lastDisposition = writeReceiptDispositionOf(lastReceipt?.status);
  // 受理即关窗，留窗的只有未发出 / 被拒 / 结果不明——内联同一句，结果不明那句就是核实提示。
  const feedback =
    lastReceipt === undefined || lastDisposition === "close"
      ? undefined
      : { tone: lastReceipt.tone, message: formatStablecoinSwapFeedback(lastReceipt, i18n) };
  const maxText = formatSwapQuantity(swap.maxAmount, sellLabel, "capacity");
  const receiveText = formatSwapQuantity(quote.receive, buyLabel);

  const sellOption = sell;
  const flip = (): void => {
    if (sellOption === undefined || buy === undefined) return;
    swap.selectSell(buy.tokenIndex);
    swap.selectBuy(sellOption.tokenIndex);
  };
  const presets =
    swap.maxAmount === undefined
      ? null
      : fundingAmountPresets(swap.maxAmount, swap.amountDecimals, t`Max`);
  const hasAmount = swap.amount.trim() !== "";
  const ctaLabel = action.isPending
    ? t`Swapping…`
    : hasAmount
      ? swapCtaText(i18n, swap.amount.trim(), sellLabel)
      : t`Enter an amount`;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!action.isPending) onOpenChange(nextOpen);
      }}
    >
      <FlatDialogContent data-testid="stablecoin-swap-dialog">
        <DialogHeader>
          <DialogTitle>{t`Swap`}</DialogTitle>
          <DialogDescription>{t`Swap stablecoins at the current market price.`}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2.5">
          <div className="relative flex flex-col gap-1">
            <InputGroup
              data-invalid={blockerMessage !== undefined || undefined}
              className={cn(
                WELL_CLASS,
                "h-auto flex-col items-stretch gap-0 px-[15px] py-[13px]",
                blockerMessage !== undefined && "border-destructive",
              )}
            >
              <span className="text-muted-foreground text-label leading-4">{t`You pay`}</span>
              <div className="mt-1 flex items-center gap-2">
                <InputGroupInput
                  data-testid="stablecoin-swap-amount"
                  aria-label={t`Pay amount`}
                  placeholder="0.00"
                  inputMode="decimal"
                  autoComplete="off"
                  value={swap.amount}
                  disabled={action.isPending}
                  onChange={(event) => guardChange(swap.amount, event.target.value, swap.setAmount)}
                  className="text-display-sm px-0 leading-8 font-bold tabular-nums"
                />
                <TokenPill
                  label={t`Pay token`}
                  value={sell}
                  options={swap.sellOptions}
                  disabled={action.isPending}
                  onChange={swap.selectSell}
                />
              </div>
              <div className="mt-2.5 flex items-center gap-1.5">
                {presets !== null && (
                  <FundingPresetChips
                    presets={presets}
                    value={swap.amount}
                    onChange={swap.setAmount}
                  />
                )}
                <span className="text-muted-foreground text-label ml-auto leading-4 whitespace-nowrap tabular-nums">
                  {maxText} {t`available`}
                </span>
              </div>
              {blockerMessage === undefined ? null : (
                <span role="alert" className="text-destructive text-label mt-2 leading-4">
                  {blockerMessage}
                </span>
              )}
              <span role="status" aria-live="polite" className="sr-only">
                {announcement}
              </span>
            </InputGroup>
            <Button
              type="button"
              variant="secondary"
              size="small"
              iconOnly
              aria-label={t`Flip tokens`}
              title={t`Flip tokens`}
              disabled={action.isPending}
              onClick={flip}
              className="border-modal hover:bg-fill absolute top-1/2 left-1/2 z-10 size-8 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px]"
            >
              <ArrowDownUp className="size-3.5" />
            </Button>
            <div className={cn(WELL_CLASS, "flex flex-col px-[15px] py-[13px]")}>
              <span className="text-muted-foreground text-label leading-4">{t`You receive (est.)`}</span>
              <div className="mt-1 flex items-center gap-2">
                <span
                  data-testid="stablecoin-swap-receive"
                  className="text-muted-foreground text-display-sm min-w-0 flex-1 leading-8 font-bold tabular-nums"
                >
                  {receiveText}
                </span>
                <TokenPill
                  label={t`Receive token`}
                  value={buy}
                  options={swap.buyOptions}
                  disabled={action.isPending}
                  onChange={swap.selectBuy}
                />
              </div>
            </div>
          </div>

          <FundingSummary
            rows={[
              {
                label: t`Estimated fee`,
                value: formatSwapQuantity(quote.estimatedFee, buyLabel),
                testId: "stablecoin-swap-fee",
              },
              { label: t`Max slippage`, value: "1%" },
            ]}
          />
          <FundingNote>
            {t`Execution is not guaranteed due to potential slippage in the order book. The swap will be partially filled if slippage is >1%.`}
          </FundingNote>

          {feedback === undefined ? null : (
            <Alert
              variant={feedback.tone === "error" ? "destructive" : "default"}
              data-testid="stablecoin-swap-feedback"
            >
              <AlertDescription>{feedback.message}</AlertDescription>
            </Alert>
          )}

          <FundingCta
            type="button"
            data-testid="stablecoin-swap-submit"
            loading={action.isPending}
            disabled={action.disabled}
            onClick={() => {
              void action.run().then((outcome) => {
                // 门挡下 / 确认取消：门 UI 自己说话，这里不出反馈。
                if (!outcome.ran) return;
                presenter.present(outcome.result);
                if (writeReceiptDisposition(outcome.result.status) === "close") onOpenChange(false);
              });
            }}
          >
            {ctaLabel}
          </FundingCta>
        </div>
      </FlatDialogContent>
    </Dialog>
  );
}
