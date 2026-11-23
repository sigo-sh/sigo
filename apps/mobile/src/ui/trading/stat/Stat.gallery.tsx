import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Card } from "../../primitives/card/Card";
import { Tag } from "../../primitives/tag/Tag";
import { Stat } from "./Stat";

function Sizes() {
  return (
    <Card className="gap-4">
      <Stat size="sm" label="sm · Entry price" value="81,520.0" />
      <Stat label="md · 24h Vol (default)" value="$12.4M" />
      <Stat size="lg" label="lg · TVL" value="$1.25M" />
      <Stat size="xl" label="xl · Rewards Earned" value="$1,284.50" mono />
      <Stat size="2xl" label="2xl · Total Value Locked" value="$412,860,123" mono />
    </Card>
  );
}

function StripInCard() {
  return (
    <Card className="flex-row gap-2">
      <Stat className="min-w-0 flex-1" label="Volume" value="$2.1M" />
      <Stat className="min-w-0 flex-1" label="Liquidity" value="$480K" />
      <Stat className="min-w-0 flex-1" label="Ends" value="Dec 31" />
      <Stat className="min-w-0 flex-1" label="Comments" value="1,024" />
    </Card>
  );
}

function BoxedGrid() {
  return (
    <View className="gap-2">
      <View className="flex-row gap-2">
        <Stat variant="card" size="lg" className="min-w-0 flex-1" label="TVL" value="$1.25M" />
        <Stat
          variant="card"
          size="lg"
          className="min-w-0 flex-1"
          label="Past Month Return"
          value="12.50%"
          tone="long"
          trailing={<Tag tone="up">APR</Tag>}
        />
      </View>
      <View className="flex-row gap-2">
        <Stat
          variant="card"
          size="lg"
          className="min-w-0 flex-1"
          label="Your Deposits"
          value="$40.00"
        />
        <Stat
          variant="card"
          size="lg"
          className="min-w-0 flex-1"
          label="All-time Earned"
          value="-$12.00"
          tone="short"
        />
      </View>
    </View>
  );
}

function AlignEnd() {
  return (
    <Card className="flex-row items-center">
      <Stat label="Position" value="BTC" />
      <Stat align="end" className="ml-auto" label="Size" value="0.0213 BTC" />
    </Card>
  );
}

function MonoAndPlaceholder() {
  return (
    <Card className="flex-row gap-2">
      <Stat className="min-w-0 flex-1" mono label="Shares" value="120.5" />
      <Stat className="min-w-0 flex-1" mono label="Avg" value="62.0¢" />
      <Stat className="min-w-0 flex-1" mono label="Current" value="—" />
      <Stat className="min-w-0 flex-1" mono label="Value" value="••••••" />
    </Card>
  );
}

export const story = defineStory({
  components: ["Stat"],
  summary:
    "统计格：标签在上、数值在下，一格只管一格，成组排布由调用方 flex。sm/md 用在卡片或 sheet 里的一排摘要，lg + variant card 是独立成卡的格子网格，xl / 2xl 是单格主角大数与概览头号数字。左标签右数值的键值行用 Row；涨跌色走 tone，别在调用点拼颜色类。",
  cases: [
    { label: "size sm / md / lg / xl / 2xl", Demo: Sizes },
    { label: "md · strip in Card", Demo: StripInCard },
    { label: "lg · variant card 2×2 · tone · trailing", Demo: BoxedGrid },
    { label: "align end (row trailing)", Demo: AlignEnd },
    { label: "mono · placeholder / masked", Demo: MonoAndPlaceholder },
  ],
});
