// Stablecoin Swap 弹窗的数量格式与回执文案（web 壳落地；分类归 `@sigla/spot` 的 `classifyStablecoinSwapReceipt`，
// 英文原文与 PM 还款文案无关、mobile 无 Swap 壳）。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type BigNumber from "bignumber.js";

import { formatCapacityQuote, formatOfficialQuote, safeBN } from "@sigla/shared-kernel";
import type {
  SpotStablecoinSwapReceipt,
  StablecoinSwapBlocker,
  StablecoinSwapFeedbackCode,
} from "@sigla/spot";
import {
  builderFeeRevokedMessage,
  formatReject,
  formatWriteError,
  notSentMessage,
  SUBMISSION_OFFLINE,
} from "@sigla/trading-kernel/headless";

import { walletErrorMessages } from "@/account/walletErrorMessages";

/**
 * 弹窗内稳定币数量固定 2 位（官方 `B3(x, 2)`）。按意图走 ADR-0132 的门：估算 / 成交额镜像官方
 * 四舍五入（`official`），MAX 是容量上限永不夸大（`capacity`）。
 */
export function formatSwapQuantity(
  value: BigNumber | undefined,
  token: string | undefined,
  intent: "official" | "capacity" = "official",
): string {
  const unit = token ?? "";
  if (value === undefined) return `-- ${unit}`.trim();
  const text = intent === "capacity" ? formatCapacityQuote(value) : formatOfficialQuote(value);
  return `${text} ${unit}`.trim();
}

/** 提交按钮旁的挡回原因；`amountRequired` 不出字（空框即按钮置灰，同官方）。 */
export function swapBlockerMessage(
  blocker: StablecoinSwapBlocker | undefined,
  sellLabel: string,
  quoteLabel: string,
  minQuoteValue: BigNumber,
  i18n: I18n,
): string | undefined {
  switch (blocker) {
    case undefined:
    case "amountRequired":
      return undefined;
    case "amountInvalid":
      return i18n._(msg`Enter a valid amount`);
    case "insufficientBalance":
      return i18n._(msg`Insufficient ${sellLabel} balance`);
    case "belowMinimum": {
      const minimum = minQuoteValue.toFixed();
      return i18n._(msg`Minimum swap value is ${minimum} ${quoteLabel}`);
    }
    case "priceUnavailable":
      return i18n._(msg`Price is unavailable. Try again shortly.`);
    case "routeUnavailable":
      return i18n._(msg`This pair cannot be swapped right now.`);
  }
}

type SwapMessage = (receipt: SpotStablecoinSwapReceipt, i18n: I18n) => string;

/** 回执 params 里的金额串（BigNumber `toFixed()`）→ 2 位镜像官方的展示。 */
function paramQuantity(value: string | undefined, token: string | undefined): string {
  return formatSwapQuantity(value === undefined ? undefined : safeBN(value), token);
}

function soldAndBought({ params }: SpotStablecoinSwapReceipt): {
  readonly sold: string;
  readonly bought: string;
} {
  const { sold, bought, sellLabel, buyLabel } = params;
  return { sold: paramQuantity(sold, sellLabel), bought: paramQuantity(bought, buyLabel) };
}

/** Swap 回执 code → 文案的穷尽映射：漏一个 code 即编译错误（ADR-0311）。 */
const STABLECOIN_SWAP_RECEIPT_MESSAGES: Record<StablecoinSwapFeedbackCode, SwapMessage> = {
  "swap.filled": (receipt, i18n) => {
    const { sold, bought } = soldAndBought(receipt);
    return i18n._(msg`Swapped ${sold} for ${bought} (before fees)`);
  },
  "swap.partial": (receipt, i18n) => {
    const { sold, bought } = soldAndBought(receipt);
    return i18n._(
      msg`Partially filled: swapped ${sold} for ${bought} (before fees). The rest was canceled because slippage exceeded 1%.`,
    );
  },
  "swap.slippage": (_receipt, i18n) =>
    i18n._(
      msg`Slippage is too high. Nothing was swapped; try a smaller amount or swap on the spot market.`,
    ),
  "swap.rejected": ({ params: { error = "" } }, i18n) =>
    formatWriteError(error, i18n, msg`Swap failed`),
  // 可能已成交：只引导核实，刻意不提示重试（锁住提交，同一笔不发第二遍）。
  "swap.unconfirmed": (_receipt, i18n) =>
    i18n._(msg`Swap status is unknown. Check your balances before swapping again.`),
  // 两写都是一笔现货 IOC 市价单，「order was not sent」措辞准确，沿用下单文案。
  "submission.offline": (_receipt, i18n) => i18n._(SUBMISSION_OFFLINE),
  "submission.notSent": (receipt, i18n) => {
    const { error } = receipt.params;
    return notSentMessage(error ? formatReject(error, i18n).trim() : "", i18n);
  },
  "spot.builderUnapproved": (_receipt, i18n) => i18n._(builderFeeRevokedMessage),
  "spot.agentInvalid": (_receipt, i18n) => i18n._(walletErrorMessages.agentInvalid),
};

/** Swap 回执 → Web 本地化文案（toast 与弹窗内联反馈共用同一句）。 */
export function formatStablecoinSwapFeedback(
  receipt: SpotStablecoinSwapReceipt,
  i18n: I18n,
): string {
  return STABLECOIN_SWAP_RECEIPT_MESSAGES[receipt.code](receipt, i18n);
}
