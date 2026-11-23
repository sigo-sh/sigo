import { Text } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { IconHero } from "./IconHero";

function Danger() {
  return (
    <IconHero
      testID="gallery-icon-hero-short"
      icon="trash-outline"
      tone="short"
      title="Remove this account from this device?"
    >
      Sigla will forget this account on this device. You can add it again at any time.
    </IconHero>
  );
}

function DangerPageLead() {
  return (
    <IconHero
      icon="cloud-offline-outline"
      tone="short"
      size="lg"
      align="start"
      title="Turn off iCloud backup?"
    >
      This deletes your whole backup from iCloud, including what your other devices added.
    </IconHero>
  );
}

function Info() {
  return (
    <IconHero icon="eye-outline" tone="info" size="sm" title="Watch-only account">
      You’re watching this address without its keys, so actions that need a signature aren’t
      available.
    </IconHero>
  );
}

function WithMeta() {
  return (
    <IconHero
      icon="eye-outline"
      tone="info"
      size="sm"
      meta={<Text className="font-mono text-body text-text-3">0x7FEA…3c21</Text>}
    >
      You can follow its positions and history, but trading needs an account you control.
    </IconHero>
  );
}

function Success() {
  return (
    <IconHero icon="checkmark" tone="long" title="Transfer succeeded">
      10 USDC arrived in your HyperEVM wallet.
    </IconHero>
  );
}

function Neutral() {
  return (
    <IconHero icon="reader-outline" tone="neutral" title="No positions yet">
      Connect a wallet to view your balances, positions and trading activity.
    </IconHero>
  );
}

export const story = defineStory({
  components: ["IconHero"],
  summary:
    "头图（色底图标块 + 标题 + 正文，竖排）：危险确认 short · 成功回执 long · 说明提示 info · 空态 / 占位 neutral；sheet 内 sm，屏内 md，整屏确认页首 lg + 左对齐。图标在左文字在右的横排状态行别用它。",
  cases: [
    { label: "short · md", Demo: Danger },
    { label: "short · lg · start", Demo: DangerPageLead },
    { label: "info · sm", Demo: Info },
    { label: "info · sm · meta, no title", Demo: WithMeta },
    { label: "long · md", Demo: Success },
    { label: "neutral · md", Demo: Neutral },
  ],
});
