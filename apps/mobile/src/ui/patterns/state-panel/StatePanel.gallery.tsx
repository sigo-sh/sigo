import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { StatePanel } from "./StatePanel";

const noop = () => undefined;

function Empty() {
  return <StatePanel testID="gallery-state-empty" message="No vaults found" />;
}

function ErrorWithRetry() {
  return (
    <StatePanel
      testID="gallery-state-error"
      message="Vault data unavailable. Check your connection and try again."
      onRetry={noop}
    />
  );
}

function Retrying() {
  return (
    <StatePanel testID="gallery-state-retrying" message="Unavailable" onRetry={noop} isRetrying />
  );
}

function SmallShort() {
  return (
    <StatePanel
      testID="gallery-state-sm"
      size="sm"
      tone="short"
      message="Recent trades are unavailable."
      onRetry={noop}
    />
  );
}

function Fill() {
  return (
    <View className="h-[320px]">
      <StatePanel
        testID="gallery-state-fill"
        fill
        title="Vault data unavailable"
        message="Check your connection and try again."
        onRetry={noop}
      />
    </View>
  );
}

export const story = defineStory({
  components: ["StatePanel"],
  summary:
    "列表 / 区块空态位的居中文字面板：空态、文案式加载、读失败 + 重试共用；fill + title 给整屏级状态。零行会被误读成金融结论的失败用 ErrorCard，有旧内容的降级用 DegradedNotice。",
  cases: [
    { label: "empty", Demo: Empty },
    { label: "error + retry", Demo: ErrorWithRetry },
    { label: "retrying", Demo: Retrying },
    { label: "sm · tone short", Demo: SmallShort },
    { label: "fill · title", Demo: Fill },
  ],
});
