import { useState } from "react";
import { Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { Icon } from "../../primitives/icon/Icon";
import { ActionMenu } from "./ActionMenu";

type Key = "new" | "templates" | "scan";

function PlusMenu() {
  const colors = useThemeColors();
  const [last, setLast] = useState<Key | null>(null);
  return (
    <View className="flex-row items-center justify-between">
      <Text className="text-body text-foreground">{last ?? "No action yet"}</Text>
      <ActionMenu<Key>
        testID="gallery-action-menu"
        title="New"
        accessibilityLabel="New"
        actions={[
          { key: "new", label: "New bot", systemImage: "plus" },
          { key: "templates", label: "Browse templates", systemImage: "sparkles" },
          { key: "scan", label: "Scan to log in", systemImage: "qrcode.viewfinder" },
        ]}
        onAction={setLast}
      >
        <View className="h-[40px] w-[40px] items-center justify-center rounded-full bg-fill-2">
          <Icon name="add" size={22} color={colors.foreground} />
        </View>
      </ActionMenu>
    </View>
  );
}

export const story = defineStory({
  components: ["ActionMenu"],
  summary:
    "动作型 pull-down 菜单：点触发件弹一组带字形的动作项，选哪项触发哪项（不打勾；要单选当前档用 Menu）。iOS 是 SwiftUI Menu + Button(systemImage)，Android 退化成动作列表原生 sheet（无图标）。",
  cases: [{ label: "plus menu", Demo: PlusMenu }],
});
