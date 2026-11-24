// 居中加载：版式未定时占住内容位的「转圈 + 可选一句说明」。
import { Text, View } from "react-native";

import { Spinner } from "../../primitives/spinner/Spinner.tsx";

interface LoadingPanelProps {
  readonly testID?: string;
  /** 转圈下的一句说明，同时充当读屏名；不传只有转圈，读屏念「正在加载…」。 */
  readonly label?: string;
  readonly fill?: boolean;
}

export function LoadingPanel({ testID, label, fill = false }: LoadingPanelProps) {
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? "正在加载…"}
      accessibilityState={{ busy: true }}
      className={`items-center gap-2 ${fill ? "flex-1 justify-center px-8" : "px-4 py-10"}`}
    >
      <Spinner />
      {label === undefined ? null : (
        <Text className="text-center text-label font-normal text-muted-foreground">{label}</Text>
      )}
    </View>
  );
}
