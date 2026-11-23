// 新建 / 编辑 bot 弹层里的头像选择（稿 `mobile-bot-sheet-form`）：卡片内 12 色点 2×6 网格（冷 → 暖）+ 形状 5×3 网格（每格 36 档头像，跟当前颜色）。
// 全部形状跟随所选颜色。受控：值与回调由表单持有。
import { Pressable, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { BotAvatarColor, BotAvatarShape, BotAvatar as BotAvatarValue } from "@sigla/bot";
import { BOT_AVATAR_COLORS, BOT_AVATAR_SHAPES } from "@sigla/bot/shell";

import { Card, Divider, fixedColors } from "../../../../ui";
import { BotAvatar } from "../../BotAvatar";

/** 读屏名：形状 / 颜色名是封闭集合，逐个给译文（en 源文兼 msgid）。 */
function useAvatarNames(): {
  shape: Record<BotAvatarShape, string>;
  color: Record<BotAvatarColor, string>;
} {
  const { t } = useLingui();
  return {
    shape: {
      coin: t`Coin`,
      candles: t`Candles`,
      bull: t`Bull`,
      bear: t`Bear`,
      diamond: t`Diamond`,
      rocket: t`Rocket`,
      bolt: t`Lightning`,
      shield: t`Shield`,
      bell: t`Bell`,
      hourglass: t`Hourglass`,
      pie: t`Pie chart`,
      trend: t`Uptrend`,
      whale: t`Whale`,
      goldbar: t`Gold bar`,
      coins: t`Coins`,
    },
    color: {
      red: t`Red`,
      orange: t`Orange`,
      amber: t`Amber`,
      green: t`Green`,
      teal: t`Teal`,
      cyan: t`Cyan`,
      blue: t`Blue`,
      indigo: t`Indigo`,
      violet: t`Violet`,
      fuchsia: t`Fuchsia`,
      pink: t`Pink`,
      slate: t`Slate`,
    },
  };
}

export function BotAvatarPicker({
  value,
  onChange,
}: {
  value: BotAvatarValue;
  onChange: (avatar: BotAvatarValue) => void;
}) {
  const { t } = useLingui();
  const names = useAvatarNames();
  return (
    // 稿：卡片内先 15 形状（5×3）、细线、再 12 色（2×6，冷 → 暖）
    <Card pad="sm" className="gap-[12px]">
      <View
        testID="bot-avatar-shapes"
        accessibilityRole="radiogroup"
        accessibilityLabel={t`Shape`}
        className="flex-row flex-wrap"
      >
        {BOT_AVATAR_SHAPES.map((shape) => {
          const selected = shape === value.shape;
          return (
            // 5 列：每格 20% 宽，内缩 2px 拼出稿里 4px 的格间距
            <View key={shape} className="w-1/5 p-[2px]">
              <Pressable
                testID={`bot-avatar-shape-${shape}`}
                accessibilityRole="radio"
                accessibilityLabel={names.shape[shape]}
                accessibilityState={{ checked: selected }}
                onPress={() => onChange({ ...value, shape })}
                className={`h-[52px] items-center justify-center rounded-card border-2 ${
                  selected ? "border-foreground bg-fill-2" : "border-transparent"
                }`}
              >
                <BotAvatar avatar={{ shape, color: value.color }} size={36} />
              </Pressable>
            </View>
          );
        })}
      </View>
      <Divider />
      <View
        testID="bot-avatar-colors"
        accessibilityRole="radiogroup"
        accessibilityLabel={t`Color`}
        className="flex-row flex-wrap gap-y-[4px]"
      >
        {BOT_AVATAR_COLORS.map((color) => {
          const selected = color === value.color;
          return (
            // 6 列、格内居中（稿 grid 6 列 justify-items center）；宽取 16.66% 不用 w-1/6——后者 6 格合计略超 100%，
            // 实测折成 5 列。稿的选中环 = 2px 底色缝 + 2px 前景环（box-shadow 不占位）：这里外圈 38 带边、内点 30，
            // 故稿里 30 点间 12 的行距 = 38 盒间 4
            <View key={color} className="w-[16.66%] items-center">
              <Pressable
                testID={`bot-avatar-color-${color}`}
                accessibilityRole="radio"
                accessibilityLabel={names.color[color]}
                accessibilityState={{ checked: selected }}
                onPress={() => onChange({ ...value, color })}
                className={`h-[38px] w-[38px] items-center justify-center rounded-full border-2 ${
                  selected ? "border-foreground" : "border-transparent"
                }`}
              >
                <View
                  className="h-[30px] w-[30px] rounded-full"
                  style={{ backgroundColor: fixedColors.botAvatar.palette[color][0] }}
                />
              </Pressable>
            </View>
          );
        })}
      </View>
    </Card>
  );
}
