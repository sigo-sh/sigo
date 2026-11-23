import { useState } from "react";

import { defineStory } from "../../gallery-kit/story";
import { Segmented } from "./Segmented";

const OPTIONS = ["Limit", "Market", "Pro"];

function Default() {
  const [value, setValue] = useState("Limit");
  return <Segmented options={OPTIONS} value={value} onChange={setValue} />;
}

function Small() {
  const [value, setValue] = useState("1d");
  return (
    <Segmented
      options={[
        { value: "1d", label: "1D" },
        { value: "1w", label: "1W" },
        { value: "1m", label: "1M" },
      ]}
      value={value}
      onChange={setValue}
      small
    />
  );
}

export const story = defineStory({
  components: ["Segmented"],
  summary:
    "中性互斥切换（订单类型 / 时间区间）。买卖方向用 SideToggle（带涨跌色），页内一级导航用 LineTabs。",
  cases: [
    { label: "default", Demo: Default },
    { label: "small", Demo: Small },
  ],
});
