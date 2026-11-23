import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { TradeIcon } from "../nav-icons/NavIcons";
import { IconButton } from "./IconButton";

function States() {
  return (
    <View className="flex-row items-center gap-2">
      <IconButton name="search" accessibilityLabel="Search" />
      <IconButton name="arrow-back" tone="strong" accessibilityLabel="Back" />
      <IconButton name="star" active accessibilityLabel="Favorite" />
      <IconButton name="notifications-outline" badge accessibilityLabel="Notifications" />
      <IconButton name="download-outline" disabled accessibilityLabel="Export" />
    </View>
  );
}

function Sizes() {
  return (
    <View className="flex-row items-center gap-2">
      <IconButton name="settings-outline" size={32} accessibilityLabel="Settings 32" />
      <IconButton name="settings-outline" accessibilityLabel="Settings 40" />
      <IconButton
        renderIcon={(color) => <TradeIcon color={color} size={20} />}
        accessibilityLabel="Trade"
      />
    </View>
  );
}

export const story = defineStory({
  components: ["IconButton"],
  summary: "纯图标按钮（顶栏 / 工具区动作），恒无底。返回键用 BackButton，带文字的动作用 Button。",
  cases: [
    { label: "muted · strong · active · badge · disabled", Demo: States },
    { label: "size · renderIcon", Demo: Sizes },
  ],
});
