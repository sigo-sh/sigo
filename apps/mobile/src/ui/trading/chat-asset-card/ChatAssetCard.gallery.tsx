import { ThemeScope } from "../../../platform/theme/ThemeScope";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { Sparkline } from "../../primitives/sparkline/Sparkline";
import { ChatAssetCard } from "./ChatAssetCard";

function Cards() {
  return (
    <ThemeScope surface="chat" className="gap-[6px] bg-background p-4">
      <ChatAssetCard
        sym="HYPE"
        title="HYPE · Long"
        subtitle="Size 0.15"
        value={{ text: "-1.94 USD (-130.5%)", tone: "short" }}
        onPress={() => undefined}
      />
      <ChatAssetCard
        sym="BTC"
        title="BTC"
        subtitle="80,886.5"
        value={{ text: "+0.12%", tone: "long" }}
        onPress={() => undefined}
      />
      <ChatAssetCard sym="ETH" title="ETH · Buy · Limit" subtitle="0.5 @ 2,300" />
    </ThemeScope>
  );
}

function WithChart() {
  const colors = useThemeColors();
  return (
    <ThemeScope surface="chat" className="gap-[6px] bg-background p-4">
      <ChatAssetCard
        sym="BTC"
        title="BTC · 1h"
        subtitle="High 82,100 · Low 80,400"
        chart={
          <Sparkline
            values={[80500, 81200, 80900, 81900]}
            color={colors.long}
            width={56}
            height={26}
          />
        }
        value={{ text: "+1.5230%", tone: "long" }}
        onPress={() => undefined}
      />
    </ThemeScope>
  );
}

export const story = defineStory({
  components: ["ChatAssetCard"],
  summary:
    "聊天里的资产卡：bot 工具结果的一行持仓 / 挂单 / 行情 / K 线（币标 + 标题 / 副标 + 可选行尾小图 + 带符号值 + 可点 chevron），排在 bot 气泡外全宽。值串与 tone 由调用方给，本件不格式化。",
  cases: [
    { label: "持仓 · 行情 · 不可点挂单", Demo: Cards },
    { label: "K 线（行尾走势线）", Demo: WithChart },
  ],
});
