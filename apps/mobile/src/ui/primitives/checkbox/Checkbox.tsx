// 勾选方框（稿 screen-trade.jsx L45 `Checkbox`）——**纯视觉**：未选 = 透明底 + 1px `text-3` 边，
// 选中 = `--primary` 实底 + `--primary-foreground` 勾。
// ⚠️ 偏离稿：稿的未选边是 `T.border`，dark 档 `#15151d` 对 bg 仅 ~1.1:1，方框整块隐形；改吃 `text-3`
// （text3 档，dark ~3.8:1 / light ~3.9:1），过 WCAG 1.4.11 控件边界 3:1。全局 `border` token 不动（卡片 / 分隔线在用）。度量走 `size` 枚举，两档均与稿逐字对齐：
// `md`=18×18/r4（稿的 Don't ask again 独立方块，`DontShowAgainRow` 用）、
// `sm`=14×14/r4（稿 L31-42 `Checkbox({ size })` 的 sm 档，`CheckRow` 用）。
//
// 🔒 不带 Pressable、不带 a11y：可点与 `accessibilityRole="checkbox"` 归外层行（`CheckRow`），
// 原语再套一层可点节点会让读屏把同一个控件念两遍。
//
// 🔒 不开数值 props：与 `src/ui` 盒式件同一条约束（度量走枚举，开了数值 props 就是打回手搓外框时代）。
//
// ⚠️ 偏离 ADR-0121 的「不能用 bottom sheet ⇒ 先 `@rn-primitives/<x>` ⇒ 才手搓」顺序：`@rn-primitives`
// 当前不是本包依赖，为一个 18px 方块引新依赖要整套过 ADR-0126 六判据 + 登记，举证成本远大于收益；
// 且 a11y 语义已由外层行的 `accessibilityRole` / `accessibilityState` 给全，不缺无障碍能力。
import { View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon } from "../icon/Icon";

const SIZE_STYLES = {
  md: { box: "h-[18px] w-[18px] rounded-xs", icon: 12 },
  sm: { box: "h-[14px] w-[14px] rounded-xs", icon: 10 },
} as const;

export function Checkbox({
  checked,
  size = "md",
}: {
  readonly checked: boolean;
  readonly size?: "sm" | "md";
}) {
  const colors = useThemeColors();
  const { box, icon } = SIZE_STYLES[size];
  return (
    <View
      // 稿 L34-38（md）/ L52-56 迁移前同款（sm）：两态都有 1px 边，只有边色与底色随勾选切换。
      className={`items-center justify-center border ${box} ${
        checked ? "border-primary bg-primary" : "border-text-3"
      }`}
    >
      {checked && <Icon name="checkmark" size={icon} color={colors.primaryForeground} />}
    </View>
  );
}
