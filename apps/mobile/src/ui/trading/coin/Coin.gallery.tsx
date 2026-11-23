import { View } from "react-native";

import { currentPerpAssetLogoIdentity } from "../../../platform/asset-branding/identity";
import { defineStory } from "../../gallery-kit/story";
import { Coin } from "./Coin";

const SYMS = ["BTC", "ETH", "HYPE", "SOL", "PURR", "UNKNOWN"] as const;

function Fallback() {
  return (
    <View className="flex-row flex-wrap items-center gap-3">
      {SYMS.map((sym) => (
        <Coin key={sym} sym={sym} />
      ))}
    </View>
  );
}

function Sizes() {
  return (
    <View className="flex-row items-center gap-3">
      {[20, 28, 34, 44].map((size) => (
        <Coin key={size} sym="BTC" size={size} />
      ))}
    </View>
  );
}

/** 带协议身份：走 logo 清单取真图，未审核 / 加载失败落回品牌色头像。 */
function WithLogo() {
  return (
    <View className="flex-row items-center gap-3">
      {["BTC", "ETH", "HYPE", "SOL"].map((coin) => (
        <Coin key={coin} sym={coin} identity={currentPerpAssetLogoIdentity(coin)} />
      ))}
    </View>
  );
}

export const story = defineStory({
  components: ["Coin"],
  summary:
    "资产圆形标识：有 identity 时走 logo 清单取真图，否则（或失败）显示品牌色 + 首字母头像。列表行请经 MarketListLogo 传 identity，别按 sym 猜 logo。",
  cases: [
    { label: "fallback (无 identity)", Demo: Fallback },
    { label: "size 20 · 28 · 34 · 44", Demo: Sizes },
    { label: "identity → logo", Demo: WithLogo },
  ],
});
