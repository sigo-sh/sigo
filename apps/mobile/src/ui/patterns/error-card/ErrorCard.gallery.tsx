import { defineStory } from "../../gallery-kit/story";
import { ErrorCard } from "./ErrorCard";

const noop = () => undefined;

function Plain() {
  return (
    <ErrorCard
      testID="gallery-error-plain"
      message="We couldn’t load your order history."
      hint="Check your connection and try again."
      onRetry={noop}
    />
  );
}

function Retrying() {
  return (
    <ErrorCard
      testID="gallery-error-retrying"
      message="We couldn’t load your order history."
      hint="Check your connection and try again."
      onRetry={noop}
      isRetrying
    />
  );
}

function CardVariant() {
  return (
    <ErrorCard
      testID="gallery-error-card"
      variant="card"
      message="We couldn’t load your account summary."
      hint="Check your connection and try again."
      onRetry={noop}
    />
  );
}

export const story = defineStory({
  components: ["ErrorCard"],
  summary:
    "终态失败卡（断网图标 + 红字说明 + 提示 + 重试）：用于零行会被误读成「没有记录 / 余额 0」的面（历史、账户摘要、返佣）。列表内容位用 plain，独立摆在页面上用 card；只要一句灰字时用 StatePanel。",
  cases: [
    { label: "plain", Demo: Plain },
    { label: "plain · retrying", Demo: Retrying },
    { label: "card", Demo: CardVariant },
  ],
});
