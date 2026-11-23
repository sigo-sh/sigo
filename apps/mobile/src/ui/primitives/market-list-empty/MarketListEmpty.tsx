import { Text, View } from "react-native";

/** 居中空态（无结果 / 品类占位）。 */
export function MarketListEmpty({ text }: { text: string }) {
  return (
    <View testID="market-list-empty" className="flex-1 items-center justify-center px-5 py-16">
      <Text className="font-normal text-label text-muted-foreground">{text}</Text>
    </View>
  );
}
