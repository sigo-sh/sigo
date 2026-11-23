import { defineStory } from "../../gallery-kit/story";
import { MarketListEmpty } from "./MarketListEmpty";

function Default() {
  return <MarketListEmpty text="No markets match your search" />;
}

export const story = defineStory({
  components: ["MarketListEmpty"],
  summary: "市场列表无结果时的一行提示。内容区够高的列表空态改用带图标的 EmptyState。",
  cases: [{ label: "default", Demo: Default }],
});
