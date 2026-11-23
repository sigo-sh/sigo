import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { IconButton } from "../../primitives/icon-button/IconButton";
import { LineTabs } from "../../primitives/line-tabs/LineTabs";
import { Segmented } from "../../primitives/segmented/Segmented";
import { Header } from "./Header";

type Variant = "title" | "right" | "sub" | "left" | "titleView" | "rightLabel";

const VARIANTS: { value: Variant; label: string }[] = [
  { value: "title", label: "title" },
  { value: "right", label: "right" },
  { value: "sub", label: "sub" },
  { value: "left", label: "left" },
  { value: "titleView", label: "titleView" },
  { value: "rightLabel", label: "rightLabel" },
];

// Header 是原生导航栏的配置件，没有可嵌进卡片的外观：这一格直接改写本 Gallery 页自己的导航栏
// （本格在页面 Header 之后提交，后写的 options 生效）。
function Live() {
  const [variant, setVariant] = useState<Variant>("title");
  return (
    <View className="gap-3">
      <Segmented options={VARIANTS} value={variant} onChange={setVariant} />
      <Text className="text-label text-muted-foreground">↑ 看本页导航栏</Text>
      {variant === "title" && <Header title="History" />}
      {variant === "right" && (
        <Header
          title="Preferences"
          right={<IconButton name="share-outline" accessibilityLabel="Share" />}
        />
      )}
      {variant === "sub" && (
        <Header
          title="History"
          border={false}
          sub={
            <LineTabs
              options={["Trades", "Funding", "Orders"]}
              value="Trades"
              onChange={() => undefined}
            />
          }
        />
      )}
      {variant === "left" && (
        <Header
          title="Bot"
          left={<IconButton name="person-circle-outline" accessibilityLabel="Bot settings" />}
          right={<IconButton name="add" accessibilityLabel="New bot" />}
        />
      )}
      {variant === "titleView" && (
        <Header
          title="BTC-USD"
          titleView={
            <View className="flex-row items-center gap-2">
              <Text className="text-title font-extrabold text-foreground">BTC-USD</Text>
              <Text className="text-label text-muted-foreground">Perp</Text>
            </View>
          }
          right={<IconButton name="star-outline" accessibilityLabel="Favorite" />}
        />
      )}
      {variant === "rightLabel" && (
        <Header title="Morning Brief" rightLabel="Edit" onRightLabelPress={() => undefined} />
      )}
    </View>
  );
}

export const story = defineStory({
  components: ["Header"],
  summary:
    "全屏页的原生导航栏（native-stack header）：标题（或自定义 titleView）+ 左右槽 / 文字栏按钮 + 可选 sub 行（tab / 搜索，渲染在屏体顶部）+ 底部分隔线。iOS 26+ 文字与图标栏按钮走系统 UIBarButtonItem。返回键由系统给，给了 left 也保留。只放 Stack 屏里，sheet 里用 SheetHeader。",
  cases: [{ label: "live（改写本页导航栏）", Demo: Live }],
});
