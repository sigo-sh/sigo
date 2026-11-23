// Chats 列表行尾的未读角标（稿 `mobile-bot`，SIGLA-2332）：数字（99+）/ @ 数，20 高胶囊；群行与私信行共用。
import { Text, View } from "react-native";

/** 行尾未读角标（稿 `mobile-bot`）：数字 / @ 数，20 高胶囊，私信行同一件。 */
export function UnreadBadge({
  label,
  testID,
}: {
  readonly label: string;
  readonly testID: string;
}) {
  return (
    <View
      testID={testID}
      className="mt-[2px] h-[20px] min-w-[20px] shrink-0 items-center justify-center rounded-full bg-primary px-[6px]"
    >
      <Text
        className="text-caption font-bold text-primary-foreground"
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {label}
      </Text>
    </View>
  );
}
