// 居中列表空态（无结果 / 分类占位）。页面级空态由后续组合件包 IconHero + 留白。
import { Text, View } from "react-native";

interface ListEmptyProps {
  readonly text: string;
  /** 默认 `list-empty`；同一屏多处空态时各自给前缀。 */
  readonly testID?: string;
}

export function ListEmpty({ text, testID = "list-empty" }: ListEmptyProps) {
  return (
    <View testID={testID} className="flex-1 items-center justify-center px-5 py-16">
      <Text className="text-center font-normal text-label text-muted-foreground">{text}</Text>
    </View>
  );
}
