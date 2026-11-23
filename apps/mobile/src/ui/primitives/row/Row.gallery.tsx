import { View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { Card } from "../card/Card";
import { Icon } from "../icon/Icon";
import { Skeleton } from "../skeleton/Skeleton";
import { Row } from "./Row";

function Sizes() {
  return (
    <View className="gap-3">
      <Card className="gap-1.5">
        <Row size="xs" mono={false} label="xs · Price" value="64,210.5" />
        <Row size="xs" mono={false} label="xs · Order ID" value="1234567890" tone="neutral" />
      </Card>
      <Card>
        <Row size="sm" label="sm · Order value" value="$1,000.00" />
        <Row size="sm" label="sm · Margin required" value="$100.00" />
      </Card>
      <Card>
        <Row label="md · Mark price (default)" value="$64,210.5" />
        <Row label="md · Size" value="0.25" sub="BTC" />
      </Card>
      <Card pad="none">
        <Row size="lg" inset label="lg · Funding rate" value="0.0100%" tone="long" />
        <Row size="lg" inset divider label="lg · Interval" value="Every hour" mono={false} />
      </Card>
    </View>
  );
}

function Tones() {
  return (
    <Card>
      <Row label="default" value="$64,210.5" />
      <Row label="long" value="+$128.40" tone="long" />
      <Row label="short" value="-$42.10" tone="short" />
      <Row label="warning" value="Pending" tone="warning" mono={false} />
      <Row label="info" value="Cross" tone="info" mono={false} />
      <Row label="neutral" value="--" tone="neutral" />
    </Card>
  );
}

function DividedList() {
  return (
    <Card pad="none">
      <Row size="lg" inset mono={false} label="Type" value="Recovery phrase" />
      <Row size="lg" inset divider mono={false} label="Added" value="2026-10-23 09:12" />
      <Row
        size="lg"
        inset
        divider
        mono={false}
        label="Language"
        value="English"
        chevron
        onPress={() => undefined}
      />
      <Row size="lg" inset divider label="Fees" chevron onPress={() => undefined} />
    </Card>
  );
}

function Interactive() {
  const colors = useThemeColors();
  return (
    <Card>
      <Row label="Fees" value="$0.42" infoHint="Show fee details" onLabelPress={() => undefined} />
      <Row label="Volume (14D)" value="$12,400.00" chevron onPress={() => undefined} />
      <Row label="Margin ratio" value="82.00%" tone="short" valueAccessibilityLabel="82%, High" />
      <Row
        label="Fees (loading)"
        trailing={<Skeleton className="w-20 rounded-xs" matchText="text-body" />}
        chevron
        onPress={() => undefined}
      />
      <Row
        label="Contract"
        value="0x1234…cdef"
        trailing={<Icon name="copy-outline" size={14} color={colors.text3} />}
      />
    </Card>
  );
}

export const story = defineStory({
  components: ["Row"],
  summary:
    "键值行（左标签右数值，默认等宽数字）。xs 是列表卡片里 gap 堆起来的紧凑键值，sm / md 是确认弹窗与表单摘要，lg + inset + divider 是卡片里逐行分隔的信息列表；跳转行开 chevron + onPress。标签在上数值在下用 Stat，设置项用 SettingsRow。",
  cases: [
    { label: "size xs / sm / md / lg", Demo: Sizes },
    { label: "tone", Demo: Tones },
    { label: "lg · inset · divider · chevron (info list)", Demo: DividedList },
    { label: "label press · row press · value a11y · trailing", Demo: Interactive },
  ],
});
