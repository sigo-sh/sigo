// 下单卡 Available 旁的充值入口（SIGLA-598 / 稿 L1004 的 ⇄ 图标）——perps 与 spot 共用。
// 落到 `/deposit` push 路由（ADR-0147 决策 1），带 `?asset=` 当前币（perp coin / spot base token 名）
// 预选资产；Deposit 屏在 capability 不支持该资产时回落 USDC。
//
// 🔴 **glyph 与去处故意不一致**：稿画的是 ⇄（转账），落点裁决是**充值**。⇄ 在 Portfolio 快捷操作里
// 代表的是 Perps ⇄ Spot 内部划转，而内部划转在本壳仍是占位（`contexts/funds` 的 _Avoid_：只做入口
// 而不完成真实划转）。按 ADR-0117 稿是形态判官，glyph 照稿不改，靠 a11y label 说清实际去处。
//
// **恒在恒可点**：不判登录态、不判 account mode——未登录时由 Deposit 屏自带的 `LoginGate` 接手，
// 入口侧再判一次只会长出第二份身份分支。
import { Pressable } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon } from "../../ui";

export function DepositShortcut({
  testID,
  coin,
}: {
  readonly testID: string;
  readonly coin: string;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={t`Deposit funds`}
      // 稿给的 13px 远低于触控下限，命中区分两轴补：
      // - **纵向靠 `py`**：RN 的 hit test 逐层按 frame 下钻，落在父行 frame 外的点根本到不了本组件，
      //   纯 hitSlop 的纵向扩展会被这行 12px 文字的高度吃掉；padding 撑起自身盒子（顺带撑高父行）才生效。
      // - **横向只靠 hitSlop，不给 `px`**：现货那行是 `Max … / Available …` 两值挤一行、双侧 `shrink`，
      //   本组件每多占 1px 宽都直接从两个数值里扣（实测 `p-1` 会把 `306.55 USDC` 截成 `306.55 US…`）。
      //   横向 hitSlop 不进布局，白拿。
      // 完整 44pt 在一行 12px 文字里拿不到——这是稿的形态代价，不是漏做。
      className="py-1"
      hitSlop={12}
      onPress={() => router.push({ pathname: "/deposit", params: { asset: coin } })}
    >
      <Icon name="swap-horizontal-outline" size={13} color={colors.primary} />
    </Pressable>
  );
}
