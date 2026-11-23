// 数量框显示口径（SIGLA-818）—— perps `order-form/` 与现货 `spot/` 两个面共用，故住区块根。
// 从「印百分比」的裸 boolean 换成和类型：布尔允许「为真但框里无值可标口径」这个非法态存在
// （拖到 0% 且清空正是这个形状），和类型把它挪到构造处收口——`ratio` 只在当前档输入非空时构造。
import { createContext, use, useState, useSyncExternalStore, type ReactNode } from "react";

/** 数量框当前印的是什么口径的东西。`ratio` 只有在当前档输入非空时可构造。 */
export type SizeFieldDisplay =
  | { readonly kind: "amount"; readonly value: string }
  | { readonly kind: "ratio"; readonly percent: number };

/**
 * 当前档输入与派生比例的读口——两个面各自从自己的 ticket controller 绑出来。
 * 读口只返回 primitive：`useSyncExternalStore` 按 `Object.is` 判变化，同值不通知 React。
 */
export interface SizeFieldSource {
  readonly subscribe: (listener: () => void) => () => void;
  /** 当前档（size / value / margin）的原始输入串。 */
  readonly readAmountValue: () => string;
  /** 草稿反算出的百分比（滑块位置），ratio 态下印这个数。 */
  readonly readPercent: () => number;
}

interface SizeFieldDisplayContextValue {
  readonly source: SizeFieldSource;
  readonly ratioRequested: boolean;
  readonly requestRatio: (requested: boolean) => void;
}

const SizeFieldDisplayContext = createContext<SizeFieldDisplayContextValue | null>(null);

/**
 * ratio 态是否被请求，按**运行时身份**存态而非裸 boolean：换市场 / 换账户后草稿是另一份，
 * 旧来路不该跟着过去。
 *
 * Provider 只存「在哪个身份下请求了 ratio」这一件低频态，**不订阅输入值**——订阅放在
 * `useSizeFieldDisplay` 里：Provider 一旦订阅输入值，每敲一个字符 context value 就换新，
 * 所有消费者跟着重渲（SIGLA-817 裁决「派生挂 hook，不挂 Provider」）。
 */
export function SizeFieldDisplayProvider({
  identity,
  source,
  children,
}: {
  /** 当前市场 + 账户的运行时身份；变化即视为另一份草稿。 */
  readonly identity: string;
  readonly source: SizeFieldSource;
  readonly children: ReactNode;
}) {
  const [ratioRequestedFor, setRatioRequestedFor] = useState<string | null>(null);
  const value: SizeFieldDisplayContextValue = {
    source,
    ratioRequested: ratioRequestedFor === identity,
    requestRatio: (requested) => setRatioRequestedFor(requested ? identity : null),
  };
  return <SizeFieldDisplayContext value={value}>{children}</SizeFieldDisplayContext>;
}

/**
 * 合成数量框的显示口径。判据只有一条：ratio 被请求 **且** 当前档输入非空——提交后清空、
 * 精度规整成空、拖到 0% 都经由「输入为空」当场退回 `amount`，不需要 effect 手动复位。
 * 不取 `percent === 0`：比例是从草稿反算取整的派生值，与「框里有没有东西」不等价。
 */
export function useSizeFieldDisplay(): {
  readonly display: SizeFieldDisplay;
  /** 拖滑块命中后调用——进入 ratio 显示态。 */
  readonly showRatio: () => void;
  /** 退出 ratio 显示态，回落数量态（聚焦清空 / 切单位等场景调用）。 */
  readonly exitRatio: () => void;
} {
  const context = use(SizeFieldDisplayContext);
  if (context === null) throw new Error("Size field display provider is missing");
  const { source, ratioRequested, requestRatio } = context;
  const amountValue = useSyncExternalStore(source.subscribe, source.readAmountValue);
  // 比例随余额 / 行情高频重算；没请求 ratio 时读常量，数量态的框不被余额 tick 拖着重渲。
  const percent = useSyncExternalStore(source.subscribe, () =>
    ratioRequested ? source.readPercent() : 0,
  );
  return {
    display:
      ratioRequested && amountValue !== ""
        ? { kind: "ratio", percent }
        : { kind: "amount", value: amountValue },
    showRatio: () => requestRatio(true),
    exitRatio: () => requestRatio(false),
  };
}
