/**
 * spot 下单回执 → toast 文案（ADR-0331 §1：两壳共用的文案表归所属 context `headless/`）。
 * 公共句取自 `@sigla/trading-kernel/headless`；与 perps 共用同一组 msgid（SIGLA-1070）。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import {
  agentInvalidMessage,
  builderFeeRevokedMessage,
  CHASE_ORDER_PLACED,
  filledMessage,
  formatReject,
  LIMIT_ORDER_PLACED,
  notSentMessage,
  SUBMISSION_OFFLINE,
  SUBMISSION_PARTIAL,
  SUBMISSION_UNKNOWN,
  TICKET_BLOCKED,
  TWAP_ORDER_SENT,
} from "@sigla/trading-kernel/headless";

import type {
  SpotOrderFeedbackCode,
  SpotOrderReceipt,
} from "../../application/order/spotOrderFeedback";

type SpotReceiptMessage = (fb: SpotOrderReceipt, i18n: I18n) => string;

/** 拒单逐条经 `formatReject`（剥 `asset=<n>`、IOC 未成交 → 官方文案）后再去重拼接（SIGLA-1101）。 */
function spotRejectReasons(fb: SpotOrderReceipt, i18n: I18n): string {
  return [...new Set(fb.errors.map((error) => formatReject(error, i18n)))].join("; ");
}

/**
 * spot 回执 code → 文案的穷尽映射（ADR-0187 决策 6）：漏一个 code 即编译错误；与 perps 共用同一组
 * msgid（SIGLA-1070）。`notSent` 与 `rejected` 文案分开：前者告诉用户可以放心重试。
 */
const SPOT_RECEIPT_MESSAGES: Record<SpotOrderFeedbackCode, SpotReceiptMessage> = {
  "spot.filled": (fb, i18n) => {
    const { side, coin = "", size = "", avgPx = "" } = fb.params;
    // 显式重查只凭 cloid 回读：拿不到成交量 / 均价时不拼空白数字，退回通用受理文案。
    if (size === "" || avgPx === "") return i18n._(msg`Order accepted`);
    return filledMessage(i18n, "spot", { side, size, coin, avgPx });
  },
  "spot.resting": (_fb, i18n) => i18n._(LIMIT_ORDER_PLACED),
  "spot.scalePlaced": (_fb, i18n) => i18n._(LIMIT_ORDER_PLACED),
  "spot.scalePartial": (_fb, i18n) => i18n._(SUBMISSION_PARTIAL),
  "spot.twapStarted": (_fb, i18n) => i18n._(TWAP_ORDER_SENT),
  "spot.chasePlaced": (_fb, i18n) => i18n._(CHASE_ORDER_PLACED),
  "spot.unknown": (_fb, i18n) => i18n._(SUBMISSION_UNKNOWN),
  "spot.scaleUnknown": (_fb, i18n) => i18n._(SUBMISSION_UNKNOWN),
  // TWAP 无 cloid，重发 = 可能开出第二条 TWAP；只引导去权威 TWAP 状态核实。
  "spot.twapUnknown": (_fb, i18n) =>
    i18n._(msg`TWAP status is unknown. Check the TWAP panel before starting another one.`),
  "spot.offline": (_fb, i18n) => i18n._(SUBMISSION_OFFLINE),
  "spot.notSent": (fb, i18n) => notSentMessage(spotRejectReasons(fb, i18n).trim(), i18n),
  "spot.blocked": (_fb, i18n) => i18n._(TICKET_BLOCKED),
  "spot.agentInvalid": (_fb, i18n) => i18n._(agentInvalidMessage),
  "spot.builderUnapproved": (_fb, i18n) => i18n._(builderFeeRevokedMessage),
  "spot.error": (fb, i18n) =>
    fb.errors.length > 0 ? spotRejectReasons(fb, i18n) : i18n._(msg`Order failed`),
};

/** spot 交易写回执 → 本地化 toast 文案。 */
export function formatSpotOrderFeedback(fb: SpotOrderReceipt, i18n: I18n): string {
  return SPOT_RECEIPT_MESSAGES[fb.code](fb, i18n);
}
