import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Button } from "../button/Button";
import { KeyedFadeIn } from "./KeyedFadeIn";

const ASSETS = ["USDC", "ETH", "BTC"];

function Default() {
  const [index, setIndex] = useState(0);
  const asset = ASSETS[index % ASSETS.length];
  return (
    <View className="gap-3">
      <KeyedFadeIn contentKey={asset}>
        <Text className="text-title font-semibold text-foreground">Deposit {asset}</Text>
      </KeyedFadeIn>
      <Button variant="secondary" size="regular" onPress={() => setIndex((i) => i + 1)}>
        Next asset
      </Button>
    </View>
  );
}

export const story = defineStory({
  components: ["KeyedFadeIn"],
  summary:
    "按 key 换内容时整块淡入（无退场）。用在「切资产 / 切市场后同位换内容」；挂载即播的循环动画别用它。",
  cases: [{ label: "change key", Demo: Default }],
});
