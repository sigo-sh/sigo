/**
 * WithdrawSummary — 「你最终会收到多少 / 费用花在哪 / 大概多久到」。
 *
 * 🔴 **稿子那行 `You will receive = {金额} {目标币}`（1:1）是编的，已删。** 真实到账额来自
 * `POST /quote`，按**目标币的 decimals** 归一——提 ETH 时按 pUSD 的 6 位算会显示成一个大到荒谬
 * 却完全不报错的数字。
 *
 * 🔴 **稿子那行「Network fee paid by Sigla」也是编的，已删。** 官方原话是
 * "Withdrawals are instant and free — **Polymarket** does not charge withdrawal fees"。
 * Sigla 没付任何东西，照抄这句 = 对用户撒谎（同 ADR-0081 决策 6 对充值稿三处编造元素的处置）。
 *
 * 🔴 **报价挂了不阻断提现**：这里置「—」+ 一句说明，CTA 照常可点（ADR-0082 决策 8）。
 * 报价不参与执行（`/withdraw` 不吃 `quoteId`），拿它当闸 = 拿供应商故障惩罚用户。
 */
import type { ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";
import { AlertTriangle } from "lucide-react";

import type { WithdrawalQuote } from "@sigla/prediction";
import { formatWireQuote, withThousands } from "@sigla/shared-kernel";

/**
 * 官方对大额提现的建议阈值（[trading/bridge/withdraw](https://docs.polymarket.com/trading/bridge/withdraw.md)）：
 * pUSD 出金要经 Uniswap v3 池换币，**池子可能枯竭** ⇒ 大额建议拆单或走第三方桥。
 * **这个数与那句话都是官方的**，不是我们编的。
 */
const LARGE_WITHDRAWAL_USD = 50_000;

export function WithdrawSummary({
  quote,
  isLoading,
  isError,
  symbol,
  amountPusd,
}: {
  /** `null` = 还没问价 / 报价映射不出来。 */
  readonly quote: WithdrawalQuote | null;
  readonly isLoading: boolean;
  readonly isError: boolean;
  /** 目标币 symbol（还没选 → null）。 */
  readonly symbol: string | null;
  readonly amountPusd: BigNumber;
}): ReactElement {
  const dash = "—";

  return (
    <div className="flex flex-col gap-1.5">
      <Row
        label={<Trans>You will receive</Trans>}
        value={
          quote === null || symbol === null ? (
            <span className="text-muted-foreground">{dash}</span>
          ) : (
            <span className="font-mono tabular-nums">
              {/* eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 目标链 token 数量（symbol 随所选币变），不是 2dp 的 quote 金额 */}
              {withThousands(quote.estReceive.toFixed(6))} {symbol}
            </span>
          )
        }
      />
      <Row
        label={<Trans>Estimated arrival</Trans>}
        value={
          quote === null ? (
            <span className="text-muted-foreground">{dash}</span>
          ) : (
            // 秒级取整就够——报价给的是毫秒，印一个「25000 毫秒」只是噪音。
            <Trans>~{Math.round(quote.estCheckoutTimeMs / 1000)}s</Trans>
          )
        }
      />
      <Row
        label={<Trans>Transaction breakdown</Trans>}
        value={
          quote === null ? (
            <span className="text-muted-foreground">{dash}</span>
          ) : (
            <span className="font-mono tabular-nums">{usd(quote.fees.totalUsd)}</span>
          )
        }
      />

      {quote !== null && (
        // 明细：**全部来自报价的真实数字**，一个都不许编。
        <div className="text-muted-foreground text-label flex flex-col gap-1 pl-0.5">
          <Row small label={<Trans>Network fee</Trans>} value={usd(quote.fees.gasUsd)} />
          <Row small label={<Trans>Service fee</Trans>} value={usd(quote.fees.serviceUsd)} />
          <Row small label={<Trans>Swap impact</Trans>} value={usd(quote.fees.swapImpactUsd)} />
        </div>
      )}

      {isError && !isLoading && (
        // 说清「这只是报价没拿到」——否则用户会以为提现本身出了问题而不敢点。
        <Note>
          <Trans>
            We couldn&apos;t fetch an estimate right now. You can still withdraw — the amounts above
            just aren&apos;t available.
          </Trans>
        </Note>
      )}

      {quote?.feesEatPrincipal === true && (
        // 🔴 真实数据算出来的告警（**不编一个最小提现额下限**——那个字段的语义是充值下限）。
        <Warning>
          <Trans>
            Fees would eat most of this withdrawal. Try a larger amount or a cheaper chain.
          </Trans>
        </Warning>
      )}

      {amountPusd.isGreaterThan(LARGE_WITHDRAWAL_USD) && (
        // 官方 Tip 原文的意思，不是我们编的：pUSD 出金经 Uniswap 池，池子可能枯竭。
        <Warning>
          <Trans>
            Large withdrawals can exhaust the swap pool. Polymarket suggests breaking this into
            smaller amounts.
          </Trans>
        </Warning>
      )}
    </div>
  );
}

/** 出金报价的费用预览：协议量化门（ADR-0132 决策 1 把 estimatedFee 归此门——确认前的预览宁可少不可多）。 */
function usd(value: BigNumber): ReactElement {
  return <span className="font-mono tabular-nums">{`$${formatWireQuote(value)}`}</span>;
}

function Row({
  label,
  value,
  small = false,
}: {
  readonly label: ReactElement;
  readonly value: ReactNode;
  readonly small?: boolean;
}): ReactElement {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={small ? "font-medium" : "text-foreground text-body font-bold"}>{label}</span>
      <span className={small ? "" : "text-foreground text-body font-bold"}>{value}</span>
    </div>
  );
}

function Note({ children }: { readonly children: ReactNode }): ReactElement {
  return <p className="text-muted-foreground text-label m-0 leading-normal">{children}</p>;
}

function Warning({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <p className="text-muted-foreground text-label m-0 flex items-start gap-1.5 leading-normal">
      <AlertTriangle className="mt-px size-[13px] shrink-0" />
      <span>{children}</span>
    </p>
  );
}
