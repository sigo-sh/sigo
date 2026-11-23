import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { ContextMenu, type ContextMenuAction } from "./ContextMenu";

type BotAction = "rename" | "duplicate" | "delete";

const ACTIONS: readonly ContextMenuAction<BotAction>[] = [
  { key: "rename", label: "Rename", systemImage: "pencil" },
  { key: "duplicate", label: "Duplicate", systemImage: "plus.square.on.square" },
  { key: "delete", label: "Delete", systemImage: "trash", tone: "short" },
];

function Row({ name, detail }: { name: string; detail: string }) {
  return (
    <View className="rounded-card bg-fill-2 px-4 py-3">
      <Text className="text-body font-semibold text-foreground">{name}</Text>
      <Text className="text-label text-text-3">{detail}</Text>
    </View>
  );
}

function LongPressRow() {
  const [last, setLast] = useState("—");
  return (
    <View className="gap-2">
      <ContextMenu
        title="Alpha bot"
        actions={ACTIONS}
        onAction={setLast}
        onPress={() => setLast("tap")}
        testID="gallery-context-menu"
      >
        <Row name="Alpha bot" detail="Long-press for actions" />
      </ContextMenu>
      <Text className="text-label text-text-3">Last: {last}</Text>
    </View>
  );
}

function WithPreview() {
  return (
    <ContextMenu
      title="Beta bot"
      actions={ACTIONS}
      onAction={() => undefined}
      preview={
        <View className="w-72 bg-background p-5">
          <Text className="text-title font-bold text-foreground">Beta bot</Text>
          <Text className="text-body text-text-3">Preview shown above the menu.</Text>
        </View>
      }
      testID="gallery-context-menu-preview"
    >
      <Row name="Beta bot" detail="Custom preview" />
    </ContextMenu>
  );
}

export const story = defineStory({
  components: ["ContextMenu"],
  summary:
    "长按上下文菜单：内容浮起 + 动作列表，tone short 为红字破坏性动作（iOS @expo/ui SwiftUI ContextMenu，可带 preview）；Android 退化成长按开动作 ChoiceSheet。主路径动作别只藏在这里。",
  cases: [
    { label: "actions · destructive · onPress", Demo: LongPressRow },
    { label: "custom preview", Demo: WithPreview },
  ],
});
