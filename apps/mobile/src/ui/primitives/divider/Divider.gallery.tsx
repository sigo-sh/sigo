import { Text } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Card } from "../card/Card";
import { Divider } from "./Divider";

function Horizontal() {
  return (
    <Card className="gap-3">
      <Text className="text-body text-foreground">Section above</Text>
      <Divider />
      <Text className="text-body text-foreground">Section below</Text>
    </Card>
  );
}

function Vertical() {
  return (
    <Card className="flex-row items-center gap-3">
      <Text className="text-body text-foreground">Volume</Text>
      <Divider orientation="vertical" />
      <Text className="text-body text-foreground">Fees</Text>
      <Divider orientation="vertical" className="h-3.5 self-center" />
      <Text className="text-body text-foreground">Short</Text>
    </Card>
  );
}

export const story = defineStory({
  components: ["Divider"],
  summary:
    "1px hair 色分隔线（读屏隐身）。两段内容之间的独立隔断用它，竖向用 orientation vertical（默认撑满，短竖线给高度类）；键值行之间改开 Row 的 divider，设置项列表由 SettingsGroup 自管。",
  cases: [
    { label: "horizontal (default)", Demo: Horizontal },
    { label: "vertical · stretch / fixed height", Demo: Vertical },
  ],
});
