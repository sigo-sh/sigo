import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { SpotStablecoinSwapReceipt } from "@sigla/spot";

import { formatStablecoinSwapFeedback } from "./stablecoinSwapText";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function receipt(
  status: SpotStablecoinSwapReceipt["status"],
  code: SpotStablecoinSwapReceipt["code"],
  params: Record<string, string> = {},
): SpotStablecoinSwapReceipt {
  return {
    status,
    finality: status === "accepted" ? "filled" : "failed",
    tone: status === "accepted" ? "success" : "error",
    code,
    params: { sellLabel: "USDC", buyLabel: "USDZZ", ...params },
  };
}

/** Swap 回执 code → 英文原文（ADR-0311 穷尽映射；mobile 无 Swap 壳）。 */
const CASES: ReadonlyArray<[string, SpotStablecoinSwapReceipt, string]> = [
  [
    "全成（金额两位镜像官方）",
    receipt("accepted", "swap.filled", { sold: "12.0582", bought: "12.18", avgPx: "0.99" }),
    "Swapped 12.06 USDC for 12.18 USDZZ (before fees)",
  ],
  [
    "部分成交",
    receipt("accepted", "swap.partial", {
      sold: "17.66",
      bought: "17.63",
      avgPx: "1.002",
      filledSize: "17.63",
      requestedSize: "20",
    }),
    "Partially filled: swapped 17.66 USDC for 17.63 USDZZ (before fees). The rest was canceled because slippage exceeded 1%.",
  ],
  [
    "滑点零成交",
    receipt("rejected", "swap.slippage"),
    "Slippage is too high. Nothing was swapped; try a smaller amount or swap on the spot market.",
  ],
  [
    "HL 拒（清洗 asset 尾巴）",
    receipt("rejected", "swap.rejected", { error: "Insufficient spot balance asset=11200" }),
    "Insufficient spot balance",
  ],
  ["HL 拒无原文", receipt("rejected", "swap.rejected", { error: "" }), "Swap failed"],
  [
    "结果不明（不劝重试）",
    receipt("unknown", "swap.unconfirmed"),
    "Swap status is unknown. Check your balances before swapping again.",
  ],
  [
    "离线",
    receipt("notSent", "submission.offline"),
    "No network connection. Your order was not sent.",
  ],
  [
    "未发出",
    receipt("notSent", "submission.notSent"),
    "Your order was not sent. Please try again.",
  ],
  [
    "builder fee 被撤",
    receipt("rejected", "spot.builderUnapproved"),
    "Builder fee authorization is no longer valid. Authorize it again via Enable Trading to keep trading.",
  ],
  [
    "agent 失效",
    receipt("rejected", "spot.agentInvalid"),
    "Your trading agent is no longer valid. Re-authorize to continue.",
  ],
];

describe("formatStablecoinSwapFeedback", () => {
  it.each(CASES)("%s", (_name, fb, expected) => {
    expect(formatStablecoinSwapFeedback(fb, i18n)).toBe(expected);
  });
});
