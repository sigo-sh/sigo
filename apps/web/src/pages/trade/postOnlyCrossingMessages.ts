import { msg } from "@lingui/core/macro";

/**
 * ALO 穿价文案（perps / spot 两张下单表共用一份，判据同源于 shared-kernel `postOnlyCrossedSide`）。
 * `inline` = 价格框下行内提示；`attemptToast` = 点 Place Order 被拦时的 error toast，
 * 逐字对齐官方（SIGLA-1073 / SIGLA-1100，两站 testnet 2026-10-07 实测）。
 */
export const postOnlyCrossingMessages = {
  ask: {
    inline: msg`Post-only buy price must be lower than the best ask price`,
    attemptToast: msg`Post-only order price must be lower than the best ask price to avoid immediately matching`,
  },
  bid: {
    inline: msg`Post-only sell price must be higher than the best bid price`,
    attemptToast: msg`Post-only order price must be higher than the best bid price to avoid immediately matching`,
  },
} as const;
