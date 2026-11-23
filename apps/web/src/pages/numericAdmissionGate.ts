/**
 * 数字输入期闸——供本文件同级的非 `NumberField` 消费点（原生 `<input>` 弹窗金额框）复用。
 * 形态对齐 `packages/uikit/src/ui/number-field.tsx` 的 `rejectEdit`：超小数位的整次编辑整体
 * 否决（不接受任何前缀截断），静默不产生可见反馈，仅 sr-only `role="status"` 播报一次
 * （ADR-0140 决策 3/6）。双轴接口复用 uikit 格式规则；旧精度单轴接口保留，避免扩迁无关消费者。
 */
import { useState } from "react";

import {
  isEditAcceptable,
  sanitizeNumberInput,
  type EditInsertionHint,
} from "@sigla/uikit/lib/number-input";

export function hasExcessDecimals(value: string, decimals: number): boolean {
  const fraction = value.split(".")[1];
  return fraction !== undefined && fraction.length > decimals;
}

function useRejectedEditAnnouncement(invalidMessage: string) {
  const [seq, setSeq] = useState(0);
  return {
    reject: () => setSeq((prev) => prev + 1),
    // 连续拒绝时文案不变不会重播；用零宽空格随 seq 奇偶切换制造文本差异，逼读屏重新播报。
    announcement: seq === 0 ? "" : invalidMessage + (seq % 2 === 1 ? "​" : ""),
  };
}

/** 格式 / 精度双轴：逐键清洗，非法块插入或超位整次拒绝，MAX 等回填不走此闸。 */
export function useAmountAdmissionGate(decimals: number, invalidMessage: string) {
  const { reject, announcement } = useRejectedEditAnnouncement(invalidMessage);
  return {
    guardChange: (
      previous: string,
      raw: string,
      accept: (value: string) => void,
      hint?: EditInsertionHint,
    ) => {
      if (!isEditAcceptable(previous, raw, {}, hint)) {
        reject();
        return;
      }
      const next = sanitizeNumberInput(raw);
      if (hasExcessDecimals(next, decimals)) {
        reject();
        return;
      }
      accept(next);
    },
    announcement,
  };
}

/** 既有消费者只限制精度，保留其公开接口，逐票接入双轴时再迁移。 */
export function useSilentDecimalGate(decimals: number, invalidMessage: string) {
  const { reject, announcement } = useRejectedEditAnnouncement(invalidMessage);
  return {
    guardChange: (next: string, accept: (value: string) => void) => {
      if (hasExcessDecimals(next, decimals)) {
        reject();
        return;
      }
      accept(next);
    },
    announcement,
  };
}
