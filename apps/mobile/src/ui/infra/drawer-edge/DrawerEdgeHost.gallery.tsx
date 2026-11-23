import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { DrawerEdgeHost } from "./DrawerEdgeHost";

function noop() {
  "worklet";
}

function Hosted() {
  return (
    <View className="h-[140px] overflow-hidden rounded-card bg-fill-2">
      <DrawerEdgeHost enabled onEdgePan={noop}>
        <View className="flex-1 items-center justify-center px-4">
          <Text className="text-body text-foreground">Tab container</Text>
        </View>
      </DrawerEdgeHost>
    </View>
  );
}

export const story = defineStory({
  components: ["DrawerEdgeHost"],
  summary:
    "全局抽屉的左边缘手势门：只包 tab 容器一处（GlobalDrawer），原生宿主从屏幕左缘 20pt 内右滑成立、子树内的 pager / 列表 / 行左滑都让它先判（Android 手势导航下只在左缘排除带内）；`onEdgePan` 是 worklet，在 UI 线程跟手。外观上不可见。",
  cases: [{ label: "hosted subtree", Demo: Hosted }],
});
