import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { QrCard } from "./QrCard";

const SAMPLE_ADDRESS = "0x7fEA4b0E5d3c2A1f9B8e7D6c5B4a3F2e1D0c9B8a";

function Medium() {
  return (
    <View className="items-center">
      <QrCard value={SAMPLE_ADDRESS} />
    </View>
  );
}

function Large() {
  return (
    <View className="items-center">
      <QrCard value={SAMPLE_ADDRESS} size="lg" />
    </View>
  );
}

function SampleLogo() {
  return (
    <View className="h-9 w-9 items-center justify-center rounded-full bg-primary">
      <Text className="font-bold text-label text-primary-foreground">B</Text>
    </View>
  );
}

function MediumWithLogo() {
  return (
    <View className="items-center">
      <QrCard value={SAMPLE_ADDRESS} logo={<SampleLogo />} />
    </View>
  );
}

function LargeWithLogo() {
  return (
    <View className="items-center">
      <QrCard value={SAMPLE_ADDRESS} size="lg" logo={<SampleLogo />} />
    </View>
  );
}

export const story = defineStory({
  components: ["QrCard"],
  summary:
    "二维码块（白底 + 近黑码点，恒不跟主题，读屏隐身）。任何要被扫的码都用它：App 内地址卡 md，导出位图的分享卡 lg（可嵌中心图标）；码旁必须另有可框选的完整地址文本。",
  cases: [
    { label: "md (default)", Demo: Medium },
    { label: "md · logo", Demo: MediumWithLogo },
    { label: "lg", Demo: Large },
    { label: "lg · logo", Demo: LargeWithLogo },
  ],
});
