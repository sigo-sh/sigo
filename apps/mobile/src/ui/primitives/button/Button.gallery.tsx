import { View } from "react-native";

import { BUTTON_SIZES, BUTTON_VARIANTS } from "@sigla/design-tokens";

import { defineStory } from "../../gallery-kit/story";
import { Button } from "./Button";

const VARIANTS = BUTTON_VARIANTS;
const SIZES = BUTTON_SIZES;

function Variants() {
  return (
    <View className="flex-row flex-wrap gap-2">
      {VARIANTS.map((variant) => (
        <Button key={variant} variant={variant} size="regular">
          {variant}
        </Button>
      ))}
    </View>
  );
}

function Sizes() {
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      {SIZES.map((size) => (
        <Button key={size} variant="primary" size={size}>
          {size}
        </Button>
      ))}
    </View>
  );
}

function Full() {
  return (
    <View className="gap-2">
      <Button variant="buy" size="large" full>
        Buy / Long
      </Button>
      <Button variant="buy" size="large" full sub="0.25 BTC · $16,052">
        Buy / Long
      </Button>
      <Button variant="sell" size="large" full>
        Sell / Short
      </Button>
      {/* 预测市场 Yes / No：结果色填充，不随涨跌配色偏好翻转 */}
      <Button variant="outcomeYes" size="large" full sub="10 shares · $6.20">
        Buy Yes
      </Button>
      <Button variant="outcomeNo" size="large" full>
        Buy No
      </Button>
    </View>
  );
}

function Disabled() {
  return (
    <View className="flex-row flex-wrap gap-2">
      {VARIANTS.map((variant) => (
        <Button key={variant} variant={variant} size="regular" disabled>
          {variant}
        </Button>
      ))}
    </View>
  );
}

function Loading() {
  return (
    <View className="gap-2">
      {VARIANTS.map((variant) => (
        <Button key={variant} variant={variant} size="large" full loading>
          {`${variant} · Submitting…`}
        </Button>
      ))}
    </View>
  );
}

function Icons() {
  return (
    <View className="gap-2">
      <Button variant="primary" size="large" full leftIcon="wallet-outline">
        Connect wallet
      </Button>
      <Button variant="destructive" size="large" full leftIcon="trash-outline">
        Remove account
      </Button>
      <View className="flex-row flex-wrap items-center gap-3">
        <Button variant="ghost" size="regular" rightIcon="arrow-forward">
          Other ways
        </Button>
        <Button variant="ghost" size="small" rightIcon="chevron-forward">
          All
        </Button>
        <Button variant="link" size="regular" leftIcon="download-outline">
          Export
        </Button>
        <Button variant="link" size="small">
          MAX
        </Button>
      </View>
    </View>
  );
}

export const story = defineStory({
  components: ["Button"],
  summary:
    "带文字的可点按钮：提交 / 确认 / 次要动作（描边档 outline）。交易方向用 buy / sell，破坏性动作用 destructive，纯文字动作（Clear filters / View all / MAX）用 link（强调色 --info）；尺寸只有 iOS 三档 small / regular / large，一律胶囊；图标走 leftIcon / rightIcon（颜色随 variant）。纯图标动作改用 IconButton，长按确认改用 HoldButton。提交在途传 loading，别在 children 里手写转圈三元，也别再用裸 Pressable 拼按钮。",
  cases: [
    { label: "variant", Demo: Variants },
    { label: "size", Demo: Sizes },
    { label: "full", Demo: Full },
    { label: "leftIcon / rightIcon", Demo: Icons },
    { label: "disabled", Demo: Disabled },
    { label: "loading", Demo: Loading },
  ],
});
