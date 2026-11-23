import { useState } from "react";

import { defineStory } from "../../gallery-kit/story";
import { DropButton } from "../../primitives/drop-button/DropButton";
import { SearchField } from "./SearchField";

function Empty() {
  const [value, setValue] = useState("");
  return <SearchField value={value} onChangeText={setValue} placeholder="Search markets" />;
}

function WithValue() {
  const [value, setValue] = useState("HYPE");
  return <SearchField value={value} onChangeText={setValue} placeholder="Search markets" />;
}

function WithTrailing() {
  const [value, setValue] = useState("");
  return (
    <SearchField
      value={value}
      onChangeText={setValue}
      placeholder="Search tokens"
      trailing={
        <DropButton
          label="Strict"
          accessibilityLabel="Strict filter"
          testID="gallery-search-trailing"
          onPress={() => undefined}
        />
      }
    />
  );
}

export const story = defineStory({
  components: ["SearchField"],
  summary:
    "搜索框：左放大镜 + 有值时清除 ×（点 × 回空）。即时过滤列表用它；要填一个值（金额 / 邮箱）用 Field。",
  cases: [
    { label: "empty", Demo: Empty },
    { label: "with value (清除 ×)", Demo: WithValue },
    { label: "trailing", Demo: WithTrailing },
  ],
});
