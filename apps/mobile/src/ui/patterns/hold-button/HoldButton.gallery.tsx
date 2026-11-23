import { useState } from "react";
import { Text, View } from "react-native";

import { useHoldToConfirm } from "../../../platform/trade-settings/galleryFixtures";
import { defineStory } from "../../gallery-kit/story";
import { HoldButton } from "./HoldButton";

function Interactive() {
  const [confirmed, setConfirmed] = useState(0);
  const hold = useHoldToConfirm({ onConfirm: () => setConfirmed((count) => count + 1) });
  return (
    <View className="gap-2">
      <HoldButton
        variant="sell"
        size="large"
        full
        progress={hold.progress}
        onHoldStart={hold.start}
        onHoldEnd={hold.cancel}
      >
        Hold to Market Close
      </HoldButton>
      <Text className="text-label text-muted-foreground">Confirmed {confirmed} time(s)</Text>
    </View>
  );
}

function Progress() {
  return (
    <View className="gap-2">
      {[0, 0.5, 1].map((progress) => (
        <HoldButton
          key={progress}
          variant="primary"
          size="large"
          full
          progress={progress}
          onHoldStart={() => undefined}
          onHoldEnd={() => undefined}
        >
          {`progress ${progress}`}
        </HoldButton>
      ))}
    </View>
  );
}

function Disabled() {
  return (
    <HoldButton
      variant="sell"
      size="large"
      full
      disabled
      progress={0}
      onHoldStart={() => undefined}
      onHoldEnd={() => undefined}
    >
      Hold to confirm
    </HoldButton>
  );
}

function Loading() {
  return (
    <HoldButton
      variant="sell"
      size="large"
      full
      loading
      progress={1}
      onHoldStart={() => undefined}
      onHoldEnd={() => undefined}
    >
      Closing…
    </HoldButton>
  );
}

export const story = defineStory({
  components: ["HoldButton"],
  summary:
    "长按确认（按住填满才提交，防误触）：批量平仓这类不可逆的大动作。计时用 @sigla/trade-settings 的 useHoldToConfirm；普通提交用 Button。",
  cases: [
    { label: "interactive · useHoldToConfirm", Demo: Interactive },
    { label: "progress 0 · 0.5 · 1", Demo: Progress },
    { label: "disabled", Demo: Disabled },
    { label: "loading", Demo: Loading },
  ],
});
