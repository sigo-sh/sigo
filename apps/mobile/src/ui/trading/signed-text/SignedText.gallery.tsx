import { Text, View } from "react-native";

import { toneClass, type TextTone } from "../../foundation/toneClass";
import { defineStory } from "../../gallery-kit/story";
import { Card } from "../../primitives/card/Card";
import { SignedText } from "./SignedText";

function Tones() {
  return (
    <View className="flex-row gap-4">
      <SignedText tone="long" text="+$1,204.50" />
      <SignedText tone="short" text="-$318.07" />
      <SignedText tone="neutral" text="$0.00" />
    </View>
  );
}

function Sizes() {
  return (
    <Card className="gap-2">
      <SignedText size="xl" tone="long" text="+$12,480.20" />
      <SignedText size="lg" mono tone="long" text="+$842.10" />
      <SignedText size="md" mono tone="short" text="-$31.62" />
      <SignedText size="sm" mono weight="semibold" tone="short" text="-4.21%" />
      <SignedText size="sm" mono weight="regular" tone="long" text="+12.80%" />
    </Card>
  );
}

function Masked() {
  return (
    <Card className="gap-2">
      <SignedText tone="long" text="+$1,204.50" masked />
      <SignedText tone="neutral" text="—" />
    </Card>
  );
}

const TONES: readonly (TextTone | undefined)[] = [
  "long",
  "short",
  "warning",
  "info",
  "neutral",
  undefined,
];

function ToneClassScale() {
  return (
    <Card className="gap-1.5">
      {TONES.map((tone) => (
        <Text key={tone ?? "default"} className={`text-body font-semibold ${toneClass(tone)}`}>
          {`toneClass(${tone === undefined ? "undefined" : `"${tone}"`})`}
        </Text>
      ))}
    </Card>
  );
}

export const story = defineStory({
  components: ["SignedText"],
  summary:
    "带方向的数（盈亏 / 涨跌 / 资金费 / 收益）：正 long、负 short、零与无数据 neutral（text-text-3）；masked 接 Hide balances，印掩码并落主文字色。套淡底的涨跌徽标用 ChangeBadge；键值行 / 统计格传 Row / Stat 的 tone；嵌在别的 Text 里的一截着色字直接用 toneClass。",
  cases: [
    { label: "tone long / short / neutral", Demo: Tones },
    { label: "size xl / lg / md / sm · mono · weight", Demo: Sizes },
    { label: "masked (Hide balances) · placeholder", Demo: Masked },
    {
      label: "toneClass scale (neutral = text-text-3, undefined = text-foreground)",
      Demo: ToneClassScale,
    },
  ],
});
