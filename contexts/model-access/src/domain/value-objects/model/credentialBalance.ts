import BigNumber from "bignumber.js";

import { safeBNNullable } from "@sigla/shared-kernel/server";

/**
 * 设置页显示的 provider 余额（OpenRouter / DeepSeek / Kimi 才有，现查不存）。金额是 provider 给的十进制字符串，
 * 只做展示。OpenRouter 查的是这把 key 自己的剩余上限；`unlimited` = 这把 key 没设上限。
 */
export type CredentialBalance =
  | {
      readonly kind: "amounts";
      readonly amounts: readonly { readonly currency: string; readonly amount: string }[];
    }
  | { readonly kind: "unlimited" };

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = { USD: "$", CNY: "¥" };

/** 展示精度：向下截断，不把余额显示得比实际多（OpenRouter 的剩余上限带 9 位小数，SIGLA-1670）。 */
const BALANCE_DECIMALS = 2;

function displayAmount(amount: string): string {
  return (
    safeBNNullable(amount)?.toFixed(BALANCE_DECIMALS, BigNumber.ROUND_DOWN) ??
    // 读不懂就原样显示，不冒充成 0
    amount
  );
}

/** 金额 → 展示串：美元和人民币用符号（`$4.21`），其他币种写代码；金额截到两位小数。 */
export function formatBalanceAmounts(
  amounts: Extract<CredentialBalance, { kind: "amounts" }>["amounts"],
): string {
  return amounts
    .map(({ currency, amount }) => {
      const symbol = CURRENCY_SYMBOLS[currency];
      const shown = displayAmount(amount);
      return symbol === undefined ? `${shown} ${currency}` : `${symbol}${shown}`;
    })
    .join(" · ");
}
