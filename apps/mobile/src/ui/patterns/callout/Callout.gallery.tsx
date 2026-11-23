import { Text } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Card } from "../../primitives/card/Card";
import { Callout } from "./Callout";

const noop = () => undefined;

function Short() {
  return (
    <Callout testID="gallery-callout-short" tone="short" icon alert>
      This asset has been delisted.
    </Callout>
  );
}

function Warning() {
  return (
    <Callout tone="warning" title="Chase runs inside this app" alert>
      Chasing only continues while the app stays in the foreground.
    </Callout>
  );
}

function Info() {
  return (
    <Callout tone="info" onDismiss={noop} dismissLabel="Dismiss">
      xyz:TSLA is a perp market deployed independently by xyz. See xyz&apos;s{" "}
      <Text className="underline">Docs</Text> for more details.
    </Callout>
  );
}

function Neutral() {
  return <Callout tone="neutral">BTC withdrawals are not available on this network yet.</Callout>;
}

function Sizes() {
  return (
    <Card className="gap-3">
      <Callout tone="warning" icon>
        sm · label — sheets, tickets, in-screen strips
      </Callout>
      <Callout tone="warning" size="md" icon>
        md · body — full-screen wallet / account flows
      </Callout>
    </Card>
  );
}

function Centered() {
  return (
    <Callout tone="short" align="center">
      Account value must be &lt;$25m to use portfolio margin in beta mode.
    </Callout>
  );
}

function WithFooter() {
  return (
    <Callout
      tone="short"
      title="Couldn’t enable trading"
      footer={<Text className="text-caption text-text-3">Technical detail (verbose errors)</Text>}
    />
  );
}

function WithAction() {
  return (
    <Callout
      tone="warning"
      title="Raid protection turned on automatically"
      footer={<Text className="text-label text-warning">Ends at 15:10 · 29m left</Text>}
      action={{ label: "Turn off", onPress: () => undefined }}
    >
      148 people joined in the last minute, about 12× the usual rate.
    </Callout>
  );
}

export const story = defineStory({
  components: ["Callout"],
  summary:
    "带底色提示框：风险披露、阻断说明、不可用说明。tone 定底色 + 文字色 + 图标（short 危险 / warning 留意 / info 提示 / neutral 弱化，neutral 只铺页面底上）。输入框下一行红字用 FieldError，可重试的读失败用 StatePanel / DegradedNotice。",
  cases: [
    { label: "short · icon · alert", Demo: Short },
    { label: "warning · title", Demo: Warning },
    { label: "info · dismissible", Demo: Info },
    { label: "neutral", Demo: Neutral },
    { label: "size sm / md (in Card)", Demo: Sizes },
    { label: "align center", Demo: Centered },
    { label: "title + footer", Demo: WithFooter },
    { label: "footer + action", Demo: WithAction },
  ],
});
