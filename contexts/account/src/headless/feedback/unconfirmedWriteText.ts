// 用户自签写动作「结果未确认」的单一文案（SIGLA-1398 包 A）：超时 / 断线时 HL 可能已受理，
// 重新签名会带新 nonce、链上算一笔独立的新动作，所以壳必须说清楚并禁一键重发。
// 判据 `isAmbiguousUserSignedWrite` 在 shared-kernel；这里只持有文案。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

const UNCONFIRMED_WRITE_MESSAGE = msg`Result not confirmed. Your request may already have gone through — check your balance and history before trying again.`;

export function unconfirmedWriteText(i18n: Pick<I18n, "_">): string {
  return i18n._(UNCONFIRMED_WRITE_MESSAGE);
}
