import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { SwipeActions } from "./SwipeActions";

function SwipeRow() {
  const [last, setLast] = useState("—");
  return (
    <View className="gap-2">
      <SwipeActions
        testID="gallery-swipe-actions"
        actions={[
          {
            key: "mute",
            label: "Mute",
            icon: "notifications-off-outline",
            tone: "info",
            onPress: () => setLast("mute"),
          },
          {
            key: "delete",
            label: "Delete",
            icon: "trash-outline",
            tone: "short",
            onPress: () => setLast("delete"),
          },
        ]}
      >
        <View className="bg-background px-4 py-4">
          <Text className="text-title font-bold text-foreground">Alpha bot</Text>
          <Text className="text-body text-muted-foreground">Swipe left for actions</Text>
        </View>
      </SwipeActions>
      <Text className="text-label text-text-3">Last: {last}</Text>
    </View>
  );
}

function FavoriteRow() {
  const [favorite, setFavorite] = useState(false);
  return (
    <SwipeActions
      testID="gallery-swipe-favorite"
      actions={[
        {
          key: "favorite",
          label: favorite ? "Unfavorite" : "Favorite",
          icon: favorite ? "star-outline" : "star",
          tone: "warning",
          onPress: () => setFavorite(!favorite),
        },
      ]}
    >
      <View className="bg-background px-4 py-4">
        <Text className="text-title font-bold text-foreground">
          HYPE-USDC {favorite ? "★" : ""}
        </Text>
        <Text className="text-body text-muted-foreground">Swipe left to favorite</Text>
      </View>
    </SwipeActions>
  );
}

export const story = defineStory({
  components: ["SwipeActions"],
  summary:
    "列表行左滑露出右侧动作键（图标 + 文字，tone info 常规 / warning 收藏 / short 破坏性），点键先收回再回调（RNGH ReanimatedSwipeable）。只是快捷路径：同样的动作要在长按菜单或详情页也能到。",
  cases: [
    { label: "mute · delete", Demo: SwipeRow },
    { label: "favorite (warning)", Demo: FavoriteRow },
  ],
});
