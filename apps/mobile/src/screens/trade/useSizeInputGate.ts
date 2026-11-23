// 数量框键入期闸的接线 hook —— perps 的 `PerpsQuantityInput` 与 spot 的 `SpotQuantityInput`
// 共用（住区块根：`no-sibling-face-import` 下共享件只能上提到最近共同祖先）。
//
// 为什么这里是 hook 而价格侧是组件（`TicketPriceField`）：价格框两壳本来就共用同一个呈现件，
// 闸直接内建即可；数量框两壳形状不同（perps 多了百分比态与 Margin 档、label 算法也不同），
// 强行统一成一个组件要收一堆 props，不如只共用「闸」这一件事。
//
// 🔒 `enabled` 必填、无默认值：数量框的单位键有 base coin / quote(USDC) / Margin 三档，三档都
// 要过闸，只有百分比态（框里印 `35%`）例外——那不是数量，不受任何精度约束。调用方按当前档位
// 把 `market` 换成 `sizeLotGate.quoteLotValidator`（精度源见该常量注释），本 hook 不关心来源，
// 只认 `LotValidator` 接口。漏传 `enabled` 是编译错误，不是静默放行。
import { useState } from "react";

import { acceptsRawEdit, onlyDecimal } from "./input-gate/numericInputGate";
import { acceptsSizeInput, sizeInputMaxLength, type LotValidator } from "./sizeLotGate";

export function useSizeInputGate({
  value,
  lotValidator,
  enabled,
  onAccept,
}: {
  readonly value: string;
  /** 当前档位的精度来源——base 档传 market，quote/Margin 档传 `sizeLotGate.quoteLotValidator`。 */
  readonly lotValidator: LotValidator;
  /** 当前是否为数量态（非百分比态）——百分比态不受任何精度约束，闸整体不罩。 */
  readonly enabled: boolean;
  readonly onAccept: (next: string) => void;
}): {
  readonly maxLength: number | undefined;
  readonly onChangeText: (raw: string) => void;
  readonly rejectionSeq: number;
} {
  const [rejectionSeq, setRejectionSeq] = useState(0);

  const onChangeText = (raw: string) => {
    const sanitized = onlyDecimal(raw);
    // 闸②（JS 兜底）：粘贴 / 中间插入这类绕开长度上限的路径仍要拦。
    // 多字符插入夹杂非数字字符 ⇒ 整块拒收（SIGLA-1116）；百分比态同样适用（框里只收数字）。
    if (!acceptsRawEdit(value, raw) || (enabled && !acceptsSizeInput(sanitized, lotValidator))) {
      // 这次 setState 同时兼两件事：播报计数 ＋ 逼一次重渲染。`value` 没变、React 不重渲的话，
      // RN 的 `useLayoutEffect` 回写就不会跑，用户敲进去的字符会一直留在 native 框里。
      setRejectionSeq((seq) => seq + 1);
      return;
    }
    onAccept(sanitized);
  };

  return {
    // 闸①（native 同步）：已到位数上限时按键在 native 层就被吞，不走「渲染 → 拒绝 → 回退」。
    maxLength: enabled ? sizeInputMaxLength(value, lotValidator) : undefined,
    onChangeText,
    rejectionSeq,
  };
}
