import { defineStory } from "../../gallery-kit/story";
import { Card } from "../../primitives/card/Card";
import { DegradedNotice } from "./DegradedNotice";

const noop = () => undefined;

function OnPage() {
  return (
    <DegradedNotice
      testID="gallery-degraded-page"
      message="Couldn’t refresh. Showing the results that loaded earlier."
      onRetry={noop}
    />
  );
}

function Retrying() {
  return (
    <DegradedNotice
      testID="gallery-degraded-retrying"
      message="Some account data couldn’t be refreshed."
      onRetry={noop}
      isRetrying
    />
  );
}

function NoRetry() {
  return <DegradedNotice testID="gallery-degraded-static" message="Referral data unavailable" />;
}

function InCard() {
  return (
    <Card>
      <DegradedNotice
        testID="gallery-degraded-card"
        message="Staking account data is unavailable."
        onRetry={noop}
      />
    </Card>
  );
}

export const story = defineStory({
  components: ["DegradedNotice"],
  summary:
    "降级提示行（图标 + 说明 + 可选重试）：内容照常在场、只是部分没刷上或暂不可用时用，旧行不让位。半透明填充底，页面底与卡片上同一写法。整块无内容用 ErrorCard / StatePanel。",
  cases: [
    { label: "on page", Demo: OnPage },
    { label: "retrying", Demo: Retrying },
    { label: "no retry", Demo: NoRetry },
    { label: "in Card", Demo: InCard },
  ],
});
