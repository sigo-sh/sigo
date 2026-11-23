/**
 * useUnconfirmedWrite —— 用户自签写动作「结果未确认」的表单层反馈（SIGLA-1398 包 A）。
 *
 * 超时 / 断线后 HL 可能已经受理；重新签名会带新 nonce，链上算一笔独立的新动作。所以 ambiguous
 * 不能当普通失败：文案改说「结果未确认」，同一表单在弹窗关掉重开之前不能再发。
 * 判据来自内核 `isAmbiguousUserSignedWrite`（只认已标注的 ambiguous），壳不靠异常文本猜。
 */
import { useState } from "react";
import { useLingui } from "@lingui/react";

import { isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";

import { unconfirmedWriteText } from "../feedback/unconfirmedWriteText";

export interface UnconfirmedWrite {
  /** 本次弹窗内是否出现过「结果未确认」；为真时同一表单禁止再发。 */
  readonly unconfirmed: boolean;
  /** 记录一次失败；只有 ambiguous 会置位。 */
  readonly reportError: (error: unknown) => void;
  /** `submitToast.resolveError` 用：先记录，再给出该失败的 toast 文案（缺省 `error.message`）。 */
  readonly resolveError: (error: unknown, fallback?: string) => string;
  /** 弹窗关闭 / 重开时复位。 */
  readonly reset: () => void;
}

export function useUnconfirmedWrite(): UnconfirmedWrite {
  const { i18n } = useLingui();
  const [unconfirmed, setUnconfirmed] = useState(false);

  const reportError = (error: unknown): void => {
    if (isAmbiguousUserSignedWrite(error)) setUnconfirmed(true);
  };

  return {
    unconfirmed,
    reportError,
    resolveError: (error, fallback) => {
      reportError(error);
      if (isAmbiguousUserSignedWrite(error)) return unconfirmedWriteText(i18n);
      return fallback ?? (error instanceof Error ? error.message : String(error));
    },
    reset: () => setUnconfirmed(false),
  };
}
