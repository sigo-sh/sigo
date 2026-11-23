// 状态族 · 居中加载（SIGLA-1596，ADR-0185）—— 版式未定时占住内容位的「转圈 + 可选一句说明」：
// sheet 表单就绪前、全屏读中共用（此前转账类 sheet 各抄一份 `Loading`，另有屏内手写的居中转圈）。
//
// 判据：版式确定的加载 ⇒ `SkeletonList` / `Skeleton`；只有文字、没有转圈的加载 ⇒ `StatePanel`；
// 按钮内在途 ⇒ `Button` / `HoldButton` 的 `loading`。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Spinner } from "../../primitives/spinner/Spinner";

interface LoadingPanelProps {
  readonly testID?: string;
  /** 转圈下的一句说明（如「Preparing wallet…」），同时充当读屏名；不传只有转圈，读屏念「Loading…」。 */
  readonly label?: string;
  /** 撑满父容器并垂直居中（整屏级加载）；不画底色，底面归父容器。默认 = 区块 / sheet 内的定高留白。 */
  readonly fill?: boolean;
}

export function LoadingPanel({ testID, label, fill = false }: LoadingPanelProps) {
  const { t } = useLingui();
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? t`Loading…`}
      accessibilityState={{ busy: true }}
      className={`items-center gap-2 ${fill ? "flex-1 justify-center px-8" : "px-gutter py-10"}`}
    >
      <Spinner />
      {label === undefined ? null : (
        <Text className="font-normal text-center text-label text-muted-foreground">{label}</Text>
      )}
    </View>
  );
}
