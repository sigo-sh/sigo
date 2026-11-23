import { useState } from "react";
import { Text } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { LineTabs } from "./LineTabs";

const OPTIONS = ["Positions", "Orders", "History"] as const;
const MANY = [
  "All",
  "Favorites",
  "Crypto",
  "AI",
  "DeFi",
  "Gaming",
  "Layer 1",
  "Layer 2",
  "Meme",
] as const;

function Sizes() {
  const [value, setValue] = useState<(typeof OPTIONS)[number]>("Positions");
  return (
    <>
      {(["sm", "md", "lg"] as const).map((size) => (
        <LineTabs key={size} options={OPTIONS} value={value} onChange={setValue} size={size} />
      ))}
    </>
  );
}

function Scrollable() {
  const [value, setValue] = useState<(typeof MANY)[number]>("All");
  return <LineTabs options={MANY} value={value} onChange={setValue} scrollable showBorder />;
}

function Gutter() {
  const [value, setValue] = useState<(typeof MANY)[number]>("Layer 2");
  return <LineTabs options={MANY} value={value} onChange={setValue} size="sm" scrollable gutter />;
}

function WithRight() {
  const [value, setValue] = useState<(typeof OPTIONS)[number]>("Orders");
  return (
    <LineTabs
      options={OPTIONS}
      value={value}
      onChange={setValue}
      right={<Text className="text-label text-muted-foreground">Cancel all</Text>}
    />
  );
}

export const story = defineStory({
  components: ["LineTabs"],
  summary:
    "下划线 tab（页内一级 / 二级导航）。要横滑切页用 SwipeTabs / SwipePager，别再手搓下划线；互斥参数切换用 Segmented。",
  cases: [
    { label: "size sm · md · lg", Demo: Sizes },
    { label: "scrollable + border", Demo: Scrollable },
    { label: "sm · scrollable + gutter（边距随内容滚、底边线贯穿）", Demo: Gutter },
    { label: "right slot", Demo: WithRight },
  ],
});
