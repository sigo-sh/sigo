import { defineStory } from "../../gallery-kit/story";
import { RetryRow } from "./RetryRow";

function Idle() {
  return <RetryRow onRetry={() => undefined} />;
}

function Retrying() {
  return <RetryRow onRetry={() => undefined} isRetrying />;
}

export const story = defineStory({
  components: ["RetryRow"],
  summary:
    "重试交互单门：Retry 按钮 + 在途「Retrying…」播报（按钮单飞）。StatePanel / ErrorCard / DegradedNotice 内部已带，只有自己排版的失败面才直接用它；别再手写 Retry 按钮。",
  cases: [
    { label: "idle", Demo: Idle },
    { label: "retrying", Demo: Retrying },
  ],
});
