import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { CardButton } from "./CardButton";

const noop = () => undefined;

function Medium() {
  return (
    <View className="flex-row gap-2">
      <CardButton label="Close" onPress={noop} />
      <CardButton label="Reverse" onPress={noop} />
      <CardButton label="TP/SL" onPress={noop} />
    </View>
  );
}

function Small() {
  return (
    <View className="flex-row items-center gap-1.5">
      <CardButton size="sm" label="Edit" onPress={noop} />
      <CardButton size="sm" label="Cancel" tone="short" onPress={noop} />
    </View>
  );
}

function Tones() {
  return (
    <View className="flex-row gap-2">
      <CardButton label="default" onPress={noop} />
      <CardButton label="short" tone="short" onPress={noop} />
      <CardButton label="Share" icon="share-outline" onPress={noop} />
    </View>
  );
}

function Disabled() {
  return (
    <View className="gap-2">
      <View className="flex-row gap-2">
        <CardButton label="default" disabled onPress={noop} />
        <CardButton label="short" tone="short" disabled onPress={noop} />
      </View>
      <View className="flex-row items-center gap-1.5">
        <CardButton size="sm" label="Edit" disabled onPress={noop} />
        <CardButton size="sm" label="Cancel" tone="short" disabled onPress={noop} />
      </View>
    </View>
  );
}

function Loading() {
  return (
    <View className="gap-2">
      <View className="flex-row">
        <CardButton label="Canceling…" tone="short" loading onPress={noop} />
      </View>
      <View className="flex-row items-center gap-1.5">
        <CardButton size="sm" label="Edit" disabled onPress={noop} />
        <CardButton size="sm" label="Canceling…" tone="short" loading onPress={noop} />
      </View>
    </View>
  );
}

export const story = defineStory({
  components: ["CardButton"],
  summary:
    "持仓 / 挂单 / 策略 / vault 卡片里的动作按钮：md 是卡底满宽动作行（放在 flex-row 里与同行均分宽），sm 是卡头小按钮（Edit / Cancel / Terminate）。平仓 / 撤单 / 终止类用 tone=short；撤单在途传 loading。卡片之外的提交 / 确认动作用 Button。",
  cases: [
    { label: "size · md", Demo: Medium },
    { label: "size · sm", Demo: Small },
    { label: "tone", Demo: Tones },
    { label: "disabled", Demo: Disabled },
    { label: "loading", Demo: Loading },
  ],
});
