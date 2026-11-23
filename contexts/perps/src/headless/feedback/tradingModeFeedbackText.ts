/**
 * tradingModeFeedbackText —— perps 改杠杆 / 切保证金模式**交易写回执 → 本地化文案**（ADR-0311）。分类归
 * `@sigla/perps`，壳只做 code → 文案的穷尽映射。
 *
 * 口径对齐 app.hyperliquid.xyz 官方前端（bundle `main.804cf997.js` 实测）：受理逐字 `Changed leverage` /
 * `Using {cross|isolated} margin mode`；`status === "err"` → **原样透出 HL 的 `response` 字符串**（经
 * `formatReject` 清洗协议尾巴），HL 没给可读原因才用兜底串，不加「请再试一次」（SIGLA-100）。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import {
  agentInvalidMessage,
  builderFeeRevokedMessage,
  formatReject,
  notSentMessage,
  SUBMISSION_OFFLINE,
} from "@sigla/trading-kernel/headless";

import type {
  PerpsTradingModeReceipt,
  TradingModeFeedbackCode,
} from "../../application/margin/tradingModeReceipt";

type TradingModeMessage = (receipt: PerpsTradingModeReceipt, i18n: I18n) => string;

const leverageChanged: TradingModeMessage = (_receipt, i18n) => i18n._(msg`Changed leverage`);

const marginModeChanged: TradingModeMessage = ({ params }, i18n) =>
  params["marginMode"] === "isolated"
    ? i18n._(msg`Using isolated margin mode`)
    : i18n._(msg`Using cross margin mode`);

/** Trading Mode 回执 code → 文案的穷尽映射：漏一个 code 即编译错误。 */
const TRADING_MODE_RECEIPT_MESSAGES: Record<TradingModeFeedbackCode, TradingModeMessage> = {
  "tradingMode.leverageUpdated": leverageChanged,
  "tradingMode.marginModeUpdated": marginModeChanged,
  // 已受理：账户回读失败只是读侧问题（权威值经 WS 收敛），文案同受理（SIGLA-498 口径）。
  "tradingMode.rejected": ({ params }, i18n) => {
    const detail = params["error"] ? formatReject(params["error"], i18n).trim() : "";
    if (detail !== "") return detail;
    return params["setting"] === "marginMode"
      ? i18n._(msg`Margin mode update failed`)
      : i18n._(msg`Leverage update failed`);
  },
  // 可能已生效：只说明正在按权威值核对，刻意不提示重试；CTA 由 awaitingConfirmation 挡着。
  "tradingMode.unconfirmed": (_receipt, i18n) =>
    i18n._(msg`We couldn't confirm this update. Checking Hyperliquid for the latest value.`),
  "submission.offline": (_receipt, i18n) => i18n._(SUBMISSION_OFFLINE),
  "submission.notSent": ({ params }, i18n) =>
    notSentMessage(params["error"] ? formatReject(params["error"], i18n).trim() : "", i18n),
  "builder.unapproved": (_receipt, i18n) => i18n._(builderFeeRevokedMessage),
  "agent.invalid": (_receipt, i18n) => i18n._(agentInvalidMessage),
};

/** Trading Mode 回执 → 本地化 toast 文案。 */
export function formatTradingModeFeedback(receipt: PerpsTradingModeReceipt, i18n: I18n): string {
  return TRADING_MODE_RECEIPT_MESSAGES[receipt.code](receipt, i18n);
}
