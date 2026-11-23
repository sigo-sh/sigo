import { defineStory } from "../../gallery-kit/story";
import { EmptyState } from "./EmptyState";

function Default() {
  return <EmptyState icon="file-tray-outline" text="No open positions" />;
}

function WithTitleAndAction() {
  return (
    <EmptyState
      icon="alarm-outline"
      title="No routines"
      text="Schedule a prompt to run on its own."
      action={{ label: "New routine", onPress: () => undefined }}
    />
  );
}

export const story = defineStory({
  components: ["EmptyState"],
  summary:
    "列表空态（IconHero neutral 头图 + 上下大留白；可选标题 + 一个 pill 操作 = ContentUnavailableView 形态），内容区够高时用；高度受限的面板仍用一行灰字。",
  cases: [
    { label: "default", Demo: Default },
    { label: "title + action", Demo: WithTitleAndAction },
  ],
});
