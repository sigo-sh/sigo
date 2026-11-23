import { useState } from "react";

import { defineStory } from "../../gallery-kit/story";
import { Toggle } from "../../primitives/toggle/Toggle";
import { SettingsRow } from "../settings-row/SettingsRow";
import { SettingsGroup } from "./SettingsGroup";

function WithTitle() {
  const [on, setOn] = useState(true);
  return (
    <SettingsGroup title="Appearance">
      <SettingsRow label="Theme" value="System" chevron onPress={() => undefined} />
      <SettingsRow label="Language" value="English" chevron onPress={() => undefined} />
      <SettingsRow
        label="Haptics"
        control={<Toggle on={on} accessibilityLabel="Haptics" onChange={setOn} />}
      />
    </SettingsGroup>
  );
}

function Untitled() {
  return (
    <SettingsGroup>
      <SettingsRow label="Version" value="1.0.0" />
      <SettingsRow label="Terms of service" chevron onPress={() => undefined} />
    </SettingsGroup>
  );
}

function WithFooter() {
  return (
    <SettingsGroup caption="Today" footer="Each day allows 30 web searches.">
      <SettingsRow label="Web searches" value="26 left" />
    </SettingsGroup>
  );
}

export const story = defineStory({
  components: ["SettingsGroup"],
  summary:
    "设置分组：可选组标题（或 HIG 全大写页眉 caption）+ 卡片 + 一列 SettingsRow + 可选分组注释（footer），末行分隔线自动收掉。偏好 / 账户这类设置列表用它；键值摘要卡用 Card + Row。",
  cases: [
    { label: "with title", Demo: WithTitle },
    { label: "untitled", Demo: Untitled },
    { label: "with caption + footer", Demo: WithFooter },
  ],
});
