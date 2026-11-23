import { defineStory } from "../../gallery-kit/story";
import { SectionTitle } from "./SectionTitle";

function Default() {
  return <SectionTitle>Trading</SectionTitle>;
}

export const story = defineStory({
  components: ["SectionTitle"],
  summary: "分组小标题（设置组 / 列表分节之上）。带卡片的设置组直接用 SettingsGroup 的 title。",
  cases: [{ label: "default", Demo: Default }],
});
