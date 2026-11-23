import { useState } from "react";

import { defineStory } from "../../gallery-kit/story";
import { SideToggle } from "./SideToggle";

function Interactive() {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  return (
    <SideToggle side={side} onChange={setSide} buyLabel="Buy / Long" sellLabel="Sell / Short" />
  );
}

function Disabled() {
  return (
    <SideToggle side="sell" onChange={() => undefined} buyLabel="Buy" sellLabel="Sell" disabled />
  );
}

export const story = defineStory({
  components: ["SideToggle"],
  summary:
    "下单票据的买卖方向草稿切换：滑动 pill + 涨跌语义色，只改草稿不提交。中性的面板切换用 Segmented，别拿它表达方向。",
  cases: [
    { label: "interactive", Demo: Interactive },
    { label: "disabled (提交在途)", Demo: Disabled },
  ],
});
