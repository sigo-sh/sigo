import { useState } from "react";

import { defineStory } from "../../gallery-kit/story";
import { TextareaField } from "./TextareaField";

function Empty() {
  const [value, setValue] = useState("");
  return (
    <TextareaField
      label="What should this bot do?"
      placeholder="For example: watch my BTC position."
      value={value}
      onChangeText={setValue}
    />
  );
}

function WithCount() {
  const [value, setValue] = useState("Warn me when margin gets tight.");
  return (
    <TextareaField label="Instructions" value={value} onChangeText={setValue} maxLength={4000} />
  );
}

function Grouped() {
  const [value, setValue] = useState("");
  return (
    <TextareaField
      variant="grouped"
      label="Each time, the bot will"
      accessibilityLabel="What the bot does each time"
      placeholder="For example: summarize BTC and ETH funding."
      footer="Routines only read. They can’t place orders or change your account."
      value={value}
      onChangeText={setValue}
      maxLength={2000}
    />
  );
}

export const story = defineStory({
  components: ["TextareaField"],
  summary:
    "多行盒式输入：label 在框上方 + 可选字数计；grouped = HIG 分组卡（全大写页眉 + 卡片底 + 注释），放在分组表单里。要输一段说明文字用它；单行值（金额 / 名字）用 Field，聊天输入栏用 ChatComposer。",
  cases: [
    { label: "empty", Demo: Empty },
    { label: "with count", Demo: WithCount },
    { label: "grouped", Demo: Grouped },
  ],
});
