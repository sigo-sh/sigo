/**
 * PortfolioMarginRepayDialog —— Portfolio Margin 账户的 Repay 弹窗（SIGLA-1003）。
 *
 * 结构照 HL 官方 PM Repay（bundle `r3`）：滑块 + Amount to Repay（多笔借款时右侧选债务）、Asset to Sell、
 * 信息行 Available Balance / Estimated Amount to Sell / Estimated Fee、Repay。PM 下手动 `borrowLend` 关闭，
 * 还款 = 现货市价单把卖出资产换成债务 token。候选 / 估算 / 下单 / 回执分类全在 `@sigla/spot` 的
 * `usePortfolioMarginRepay`（ADR-0311）；本组件只把回执落到 toast + 内联反馈，并按 `writeReceiptDisposition`
 * 关 / 留窗（受理关；未发出 / 被拒留窗；结果不明留窗且提交已锁）。Earn 页与 Trade 页 spot 行共用。
 */
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import type BigNumber from "bignumber.js";

import { useMasterAddress } from "@sigla/account";
import { writeReceiptDisposition, writeReceiptDispositionOf } from "@sigla/account/shell";
import { useLendingAccountState } from "@sigla/lending";
import { useUserFees } from "@sigla/perps";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatOfficialQuote,
  formatTruncatedAmount,
} from "@sigla/shared-kernel";
import { usePortfolioMarginRepay } from "@sigla/spot";
import { maskBalance, useMaxSlippageBps } from "@sigla/trade-settings";
import { useIsCompactViewport } from "@sigla/uikit/hooks/use-is-compact-viewport";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@sigla/uikit/ui/drawer";
import { Field, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@sigla/uikit/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";
import { RatioSlider } from "@sigla/widgets";

import { useAmountAdmissionGate } from "@/pages/numericAdmissionGate";
import { tradeLink } from "@/platform/routing/appEntry";

import { useMaskBalances } from "../../balance-privacy/useMaskBalances";
import { useReceiptToastPresenter } from "../account-activity/useOrderReceiptPresenter";
import {
  formatPortfolioMarginRepayFeedback,
  portfolioMarginRepayBlockerMessage,
} from "./portfolioMarginRepayText";

interface PortfolioMarginRepayDialogProps {
  readonly open: boolean;
  /** 打开时的债务 token；弹窗内可改选其它借款。 */
  readonly debtToken: number;
  readonly onOpenChange: (open: boolean) => void;
}

/** 弹窗数量：按给定位数向下截断补零（分隔符走数字格式偏好）；未到 ⇒ `-- {asset}`。 */
function quantity(value: BigNumber | undefined, decimals: number, asset: string): string {
  return value === undefined ? `-- ${asset}` : `${formatTruncatedAmount(value, decimals)} ${asset}`;
}

export function PortfolioMarginRepayDialog({
  open,
  debtToken,
  onOpenChange,
}: PortfolioMarginRepayDialogProps) {
  const { t, i18n } = useLingui();
  const maskBalances = useMaskBalances();
  const isCompact = useIsCompactViewport();
  const { locale } = useParams({ from: "/$locale" });
  const address = useMasterAddress();
  const fees = useUserFees(address, ACTIVE_MARKET_DATA_DEMAND).data;
  const lendingAccount = useLendingAccountState(address);
  const maxSlippageBps = useMaxSlippageBps();
  const repay = usePortfolioMarginRepay({
    address,
    initialDebtToken: debtToken,
    takerFeeRate: fees?.spotTakerRate,
    maxSlippageBps,
    demand: ACTIVE_MARKET_DATA_DEMAND,
    refreshLending: async () => {
      await lendingAccount.refetch();
    },
  });
  const { debt, sell, action } = repay;
  const presenter = useReceiptToastPresenter(
    { phase: action.isPending ? "confirming" : null, loading: t`Repaying…` },
    formatPortfolioMarginRepayFeedback,
  );
  const { guardChange, announcement } = useAmountAdmissionGate(
    repay.amountDecimals,
    t`Invalid value`,
  );

  const debtLabel = debt?.label ?? "";
  const sellLabel = sell?.label ?? "";
  const blockerMessage = portfolioMarginRepayBlockerMessage(
    repay.blocker,
    sellLabel,
    repay.minQuoteValue,
    i18n,
  );
  const lastReceipt = repay.lastReceipt;
  const lastDisposition = writeReceiptDispositionOf(lastReceipt?.status);
  // 受理即关窗，留窗的只有未发出 / 被拒 / 结果不明——内联同一句，结果不明那句就是核实提示。
  const feedback =
    lastReceipt === undefined || lastDisposition === "close"
      ? undefined
      : { tone: lastReceipt.tone, message: formatPortfolioMarginRepayFeedback(lastReceipt, i18n) };
  const sizeDecimals = sell?.route.market.szDecimals ?? 2;

  const Header = isCompact ? DrawerHeader : DialogHeader;
  const Title = isCompact ? DrawerTitle : DialogTitle;
  const Description = isCompact ? DrawerDescription : DialogDescription;
  const Footer = isCompact ? DrawerFooter : DialogFooter;

  const body = (
    <>
      <Header
        className={
          isCompact
            ? "px-0 pt-0 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-left"
            : undefined
        }
      >
        <Title>
          <Trans>Repay</Trans>
        </Title>
        <Description>
          <Trans>Repay borrows from your {sellLabel || debtLabel} available balance.</Trans>
        </Description>
      </Header>

      <FieldGroup className="gap-3">
        <RatioSlider value={repay.percent} onChange={repay.setPercent} />
        <Field data-invalid={blockerMessage !== undefined}>
          <InputGroup>
            <InputGroupAddon align="inline-start">
              <Trans>Amount to Repay</Trans>
            </InputGroupAddon>
            <InputGroupInput
              data-testid="pm-repay-amount"
              aria-label={t`Amount to Repay`}
              className="text-right"
              inputMode="decimal"
              autoComplete="off"
              value={repay.amountInput}
              disabled={action.isPending}
              onChange={(event) =>
                guardChange(repay.amountInput, event.target.value, repay.setAmountInput)
              }
            />
            <InputGroupAddon align="inline-end">
              {repay.debts.length > 1 ? (
                <Select
                  value={debt === undefined ? "" : String(debt.token)}
                  onValueChange={(next) => {
                    const option = repay.debts.find((item) => String(item.token) === next);
                    if (option !== undefined) repay.selectDebt(option.token);
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label={t`Borrowed asset`}
                    disabled={action.isPending}
                  >
                    <SelectValue>{debtLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {repay.debts.map((item) => (
                        <SelectItem key={item.token} value={String(item.token)}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : (
                debtLabel
              )}
            </InputGroupAddon>
          </InputGroup>
          <span role="status" aria-live="polite" className="sr-only">
            {announcement}
          </span>
        </Field>
        <Field data-invalid={blockerMessage !== undefined}>
          <FieldLabel htmlFor="pm-repay-sell" className="sr-only">
            <Trans>Asset to Sell</Trans>
          </FieldLabel>
          <Select
            value={sell === undefined ? "" : String(sell.token)}
            onValueChange={(next) => {
              const option = repay.sellOptions.find((item) => String(item.token) === next);
              if (option !== undefined) repay.selectSell(option.token);
            }}
          >
            <SelectTrigger
              id="pm-repay-sell"
              data-testid="pm-repay-sell"
              aria-label={t`Asset to Sell`}
              disabled={action.isPending || repay.sellOptions.length === 0}
              className="w-full"
            >
              <SelectValue placeholder={t`Asset to Sell`}>{sell?.label}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {repay.sellOptions.map((option) => (
                  <SelectItem key={option.token} value={String(option.token)}>
                    <span className="flex w-full justify-between gap-3">
                      <span>{option.label}</span>
                      <span className="text-muted-foreground">
                        {maskBalance(`$${formatOfficialQuote(option.usdValue)}`, maskBalances)}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {blockerMessage === undefined ? null : <FieldError>{blockerMessage}</FieldError>}
        </Field>
      </FieldGroup>

      <dl className="text-label flex flex-col gap-1">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">
            <Trans>Available Balance</Trans>
          </dt>
          <dd data-testid="pm-repay-available">
            {maskBalance(quantity(repay.availableBalance, sizeDecimals, sellLabel), maskBalances)}
          </dd>
        </div>
        {repay.estimatedAmountToSell === undefined ? null : (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">
              <Trans>Estimated Amount to Sell</Trans>
            </dt>
            <dd data-testid="pm-repay-amount-to-sell">
              {quantity(repay.estimatedAmountToSell, repay.amountToSellDecimals, sellLabel)}
            </dd>
          </div>
        )}
        {repay.estimatedFee === undefined ? null : (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">
              <Trans>Estimated Fee</Trans>
            </dt>
            <dd data-testid="pm-repay-fee">{quantity(repay.estimatedFee, 2, debtLabel)}</dd>
          </div>
        )}
      </dl>

      {feedback === undefined || lastReceipt === undefined ? null : (
        <Alert
          variant={feedback.tone === "error" ? "destructive" : "default"}
          data-testid="pm-repay-feedback"
        >
          <AlertDescription>
            {feedback.message}
            {lastReceipt.code === "swap.slippage" ? (
              <>
                {" "}
                <Trans>
                  Manually swap{" "}
                  <Link
                    {...tradeLink(locale, lastReceipt.params["marketDisplayName"] ?? "")}
                    className="underline"
                  >
                    here
                  </Link>
                  .
                </Trans>
              </>
            ) : null}
          </AlertDescription>
        </Alert>
      )}

      <Footer>
        <Button
          type="button"
          data-testid="pm-repay-submit"
          className="w-full"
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
          <Trans>Repay</Trans>
        </Button>
      </Footer>
    </>
  );

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!action.isPending) onOpenChange(nextOpen);
  };

  if (isCompact) {
    return (
      <Drawer open={open} onOpenChange={handleOpenChange} dismissible={!action.isPending}>
        <DrawerContent
          className="gap-3 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+16px)]"
          data-testid="pm-repay-dialog"
        >
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="pm-repay-dialog">{body}</DialogContent>
    </Dialog>
  );
}
