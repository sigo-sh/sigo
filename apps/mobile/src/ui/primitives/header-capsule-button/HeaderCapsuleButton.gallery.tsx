import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { HeaderCapsuleButton } from "./HeaderCapsuleButton";

// react-doctor-disable-next-line react-doctor/only-export-components -- Gallery 故事内的展示件，只经 story 对象注册，不需要 Fast Refresh 热替换
function Avatar() {
  return <View className="h-[32px] w-[32px] rounded-full bg-fill-2" />;
}

// react-doctor-disable-next-line react-doctor/only-export-components -- Gallery 故事内的展示件，只经 story 对象注册，不需要 Fast Refresh 热替换
function Variants() {
  return (
    <View className="items-start gap-[12px]">
      <HeaderCapsuleButton accessibilityLabel="Grok Bot" onPress={() => undefined}>
        <Avatar />
        <Text numberOfLines={1} className="shrink text-title font-bold text-foreground">
          Grok Bot
        </Text>
      </HeaderCapsuleButton>
      <HeaderCapsuleButton accessibilityLabel="long name" onPress={() => undefined}>
        <Avatar />
        <Text numberOfLines={1} className="shrink text-title font-bold text-foreground">
          a-very-long-bot-name-that-should-truncate
        </Text>
      </HeaderCapsuleButton>
    </View>
  );
}

export const story = defineStory({
  components: ["HeaderCapsuleButton"],
  summary:
    "导航栏标题胶囊（Header titleView 槽：对话头 bot 名、行情币对块）。44 高与系统栏按钮同高；iOS 26+ 可交互 Liquid Glass（按下放大发亮、松手回弹），旧系统 / Android 退无底 Pressable。children 只放纯视觉件。",
  cases: [{ label: "avatar + name · long name", Demo: Variants }],
});
