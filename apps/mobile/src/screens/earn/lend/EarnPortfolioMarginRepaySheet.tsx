// Explore › Earn 的 Portfolio Margin 卖币还款 sheet（SIGLA-1048）——对位 web `PortfolioMarginRepayDialog`。
//
// PM 下手动 `borrowLend` 关闭，还款 = 现货市价单把卖出资产换成债务 token（沿用 spot 下单路径，含 builder
// fee）。候选 / 估算 / 下单 / 回执分类全在 `@sigla/spot` 的 `usePortfolioMarginRepay`（ADR-0311），本件只渲染：
// 滑块 + Amount to Repay（多笔借款时 chip 选债务）、Asset to Sell（chip 带 USD 估值）、信息行
// Available Balance / Estimated Amount to Sell / Estimated Fee、Repay。回执经 `useWriteReceiptPresenter`
// （sheet 面）呈现：受理 ⇒ 关 sheet 后 toast；未发出 / 被拒 / 结果不明 ⇒ 留 sheet、结果行落在本 sheet 里
// （结果不明时提交已被内核锁住）；滑点零成交时给「去现货手动换」入口（官方 "Manually swap here"）。
// ⚠️ 签名活路径——testnet QA 跑通方可上生产。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { useLendingAccountState } from "@sigla/lending";
import { useUserFees } from "@sigla/perps";
import { formatOfficialQuote, formatTruncatedAmount } from "@sigla/shared-kernel";
import { usePortfolioMarginRepay } from "@sigla/spot";
import { useHideBalances, useMaxSlippageBps } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Button, Card, Chip, Field, FieldError, PercentSlider, Row } from "../../../ui";
import { useWriteReceiptPresenter } from "../../trade/useWriteReceiptPresenter";
import { WriteResultRow } from "../../trade/WriteResultRow";
import { admitDecimalAmountInput } from "../decimalAmountInput";
import { EarnSheetFrame } from "./EarnAmountSheetView";
import type { EarnSheetSession } from "./EarnLendingSheets";
import {
  formatPortfolioMarginRepayFeedback,
  portfolioMarginRepayBlockerMessage,
} from "./earnWriteCopy";

const QUOTE_DECIMALS = 2;

/**
 * 弹窗数量：按给定位数向下截断（分隔符走数字格式偏好）；三行皆用户资金/手续费口径，统一遮。
 * `value` 未到时印 `-- {asset}` 占位，不是「真有值」，不遮。
 */
function quantity(
  value: BigNumber | undefined,
  decimals: number,
  asset: string,
  hideBalances: boolean,
): string {
  const text =
    value === undefined ? `-- ${asset}` : `${formatTruncatedAmount(value, decimals)} ${asset}`;
  return maskBalance(text, hideBalances && value !== undefined);
}

export function EarnPortfolioMarginRepaySheet({ session }: { readonly session: EarnSheetSession }) {
  const { t, i18n } = useLingui();
  const demand = useScreenDemand();
  const { address } = session;
  const fees = useUserFees(address, demand).data;
  const lendingAccount = useLendingAccountState(address);
  const maxSlippageBps = useMaxSlippageBps();
  const hideBalances = useHideBalances();
  const presenter = useWriteReceiptPresenter({ surface: "sheet" });

  const repay = usePortfolioMarginRepay({
    address,
    initialDebtToken: session.selectedToken,
    takerFeeRate: fees?.spotTakerRate,
    maxSlippageBps,
    demand,
    refreshLending: async () => {
      await lendingAccount.refetch();
    },
  });
  const { debt, sell, action } = repay;
  const pending = action.isPending;
  const debtLabel = debt?.label ?? "";
  const sellLabel = sell?.label ?? "";
  const blockerMessage = portfolioMarginRepayBlockerMessage(
    repay.blocker,
    sellLabel,
    repay.minQuoteValue,
    i18n,
  );
  const lastReceipt = repay.lastReceipt;
  // 数量展示位数同 web `PortfolioMarginRepayDialog`：卖出资产按其现货盘 szDecimals（未选定时 2 位），
  // 费用以债务 token（quote）计，2 位。
  const sizeDecimals = sell?.route.market.szDecimals ?? QUOTE_DECIMALS;
  const clear = () => presenter.clear();
  const submit = () => {
    presenter.clear();
    void action.run().then((outcome) => {
      if (!outcome.ran) {
        presenter.presentBlocked(outcome.reason);
        return;
      }
      const receipt = outcome.result;
      if (
        presenter.present(receipt, formatPortfolioMarginRepayFeedback(i18n, receipt)) === "close"
      ) {
        session.onClose();
      }
    });
  };

  return (
    <EarnSheetFrame testID="earn-pm-repay" title={t`Repay`}>
      <Text className="font-normal text-body leading-relaxed text-muted-foreground">
        {i18n._(
          msg({
            message: `Repay borrows from your ${ph({ asset: sellLabel || debtLabel })} available balance.`,
          }),
        )}
      </Text>
      {repay.debts.length > 1 && (
        <View testID="earn-pm-repay-debts" className="gap-2">
          <Text className="text-label font-semibold text-muted-foreground">{t`Borrowed asset`}</Text>
          <View className="flex-row flex-wrap gap-1.5">
            {repay.debts.map((item) => (
              <Chip
                key={item.token}
                testID={`earn-pm-repay-debt-${String(item.token)}`}
                on={item.token === debt?.token}
                onPress={() => {
                  if (pending || item.token === debt?.token) return;
                  clear();
                  repay.selectDebt(item.token);
                  session.onSelectToken(item.token);
                }}
              >
                {item.label}
              </Chip>
            ))}
          </View>
        </View>
      )}
      <PercentSlider
        value={repay.percent}
        onChange={(percent) => {
          clear();
          repay.setPercent(percent);
        }}
      />
      <Field
        testID="earn-pm-repay-amount"
        label={t`Amount to Repay`}
        value={repay.amountInput}
        onChangeText={(text) => {
          const next = admitDecimalAmountInput(text, repay.amountInput, repay.amountDecimals);
          if (next === repay.amountInput) return;
          clear();
          repay.setAmountInput(next);
        }}
        editable={!pending}
        inputMode="decimal"
        keyboardType="decimal-pad"
        unit={debtLabel}
      />
      <View testID="earn-pm-repay-sell" className="gap-2">
        <Text className="text-label font-semibold text-muted-foreground">{t`Asset to Sell`}</Text>
        <View className="flex-row flex-wrap gap-1.5">
          {repay.sellOptions.map((option) => (
            <Chip
              key={option.token}
              testID={`earn-pm-repay-sell-${String(option.token)}`}
              on={option.token === sell?.token}
              onPress={() => {
                if (pending || option.token === sell?.token) return;
                clear();
                repay.selectSell(option.token);
              }}
            >
              {`${option.label} · $${formatOfficialQuote(option.usdValue)}`}
            </Chip>
          ))}
        </View>
        {blockerMessage !== undefined && (
          <FieldError testID="earn-pm-repay-blocker">{blockerMessage}</FieldError>
        )}
      </View>
      <Card pad="none">
        <Row
          size="sm"
          inset
          label={t`Available Balance`}
          value={quantity(repay.availableBalance, sizeDecimals, sellLabel, hideBalances)}
          testID="earn-pm-repay-available"
        />
        {repay.estimatedAmountToSell !== undefined && (
          <Row
            size="sm"
            inset
            label={t`Estimated Amount to Sell`}
            value={quantity(
              repay.estimatedAmountToSell,
              repay.amountToSellDecimals,
              sellLabel,
              hideBalances,
            )}
            testID="earn-pm-repay-amount-to-sell"
          />
        )}
        {repay.estimatedFee !== undefined && (
          <Row
            size="sm"
            inset
            label={t`Estimated Fee`}
            value={quantity(repay.estimatedFee, QUOTE_DECIMALS, debtLabel, hideBalances)}
            testID="earn-pm-repay-fee"
          />
        )}
      </Card>
      <WriteResultRow notice={presenter.notice} testIDPrefix="earn-pm-repay-feedback" />
      {presenter.notice !== null && lastReceipt?.code === "swap.slippage" && (
        <Button
          testID="earn-pm-repay-manual-swap"
          variant="secondary"
          size="regular"
          full
          onPress={() => session.onOpenMarket(lastReceipt.params["marketDisplayName"] ?? "")}
        >
          {t`Manually swap`}
        </Button>
      )}
      <Button
        testID="earn-pm-repay-submit"
        size="large"
        full
        loading={action.isPending}
        disabled={action.disabled}
        onPress={submit}
      >
        {t`Repay`}
      </Button>
    </EarnSheetFrame>
  );
}
