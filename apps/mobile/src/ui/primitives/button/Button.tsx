// 自建原语 · 按钮（mobile-ui-kit issue 01）—— 1:1 对照设计稿 ui.jsx `Btn`，NativeWind className 实现。
// 变体 primary/secondary/outline/ghost/link/destructive/buy/sell/outcomeYes/outcomeNo（词表 = design-tokens 的 ButtonVariant，ADR-0331 §5）× 尺寸 small/regular/large（iOS controlSize，ADR-0203）× full/disabled/loading，可带左 / 右图标。
// 设计偏好（mockup CLAUDE.md）「最小化边框 + 填充态控件」优先于 mockup 字面：secondary/ghost 不描边（填充/纯文字）；`outline` 是唯一描边档。
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";

import type { ButtonVariant } from "@sigla/design-tokens";

import type { ThemePalette } from "../../../platform/theme/palette";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { BUTTON_SIZE_HEIGHT, type ButtonSize } from "../../foundation/buttonSize";
import { hitSlopFor } from "../../foundation/hitTarget";
import type { IconName } from "../../foundation/iconName";
import { capsule } from "../../foundation/radius";
import { Icon } from "../icon/Icon";
import { OnFillSpinner } from "../spinner/Spinner";

// `destructive` = 不可逆的破坏性动作（移除账户 / 删除），淡危险底 + 危险字；交易卖出方向仍用 `down`。
// `link` / `ghost` = 纯文字动作（Clear filters / View all / Later / Retry），强调色（`--info`，ADR-0203 决策 4）字、无底。
// 纯文字两档不吃横向内边距、贴着上下文对齐，触达面由 hitSlop 补。
// `outcomeYes` / `outcomeNo` = 预测市场 Yes / No 专用（Buy Yes / Buy No），底吃结果色填充，**不随配色偏好翻转**
// （ADR-0139 决策 10，SIGLA-2170）；交易方向（Buy / Sell · Long / Short）仍用 `buy` / `sell`。
type Variant = ButtonVariant;
type Size = ButtonSize;

interface ButtonProps {
  children: ReactNode;
  onPress?: () => void;
  /** 按下 / 松手（长按交互用，见 `HoldButton`）。 */
  onPressIn?: () => void;
  onPressOut?: () => void;
  variant?: Variant;
  size?: Size;
  /** 文案左侧图标（`IconName`，经 `Icon` 单门：iOS SF Symbol · Android Ionicons）；颜色与尺寸随 `variant` / `size`，调用点不选色。`loading` 时让位给转圈。 */
  leftIcon?: IconName;
  /** 文案右侧图标（前进箭头 / 外链等），同 `leftIcon` 的取色规则。 */
  rightIcon?: IconName;
  full?: boolean;
  disabled?: boolean;
  /**
   * 异步动作在途（ADR-0185 决策 4）：文案前加一颗转圈、不响应点按、读屏报 busy。
   * 转圈色由 `variant` 推导，调用点不选色；底色保持变体本色（不降成 disabled 灰面）——
   * 「正在做」与「做不了」是两种状态。文案照常显示，在途进度（如 `Signing… (1/2)`）直接写进 children。
   */
  loading?: boolean;
  /** 🔒 只收布局类（外边距 / 对齐 / flex），颜色 / 字号 / 圆角归变体，别在这里覆盖。 */
  className?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
  /**
   * 主文案下的一行小字（下单按钮的数量换算）。颜色跟随变体前景，字重 mono 500、caption / 14。
   * 按钮高仍由档位钉死，副标不把按钮撑高。`null` / 空串 = 不印。
   */
  sub?: string | null;
}

// 各变体的容器底色 + 文字色（全走 token className）。
const VARIANT_BG = {
  primary: "bg-primary",
  buy: "bg-long-fill",
  sell: "bg-short-fill",
  outcomeYes: "bg-outcome-yes-fill",
  outcomeNo: "bg-outcome-no-fill",
  secondary: "bg-fill-2",
  outline: "bg-transparent border border-border",
  ghost: "bg-transparent",
  destructive: "bg-short-wash",
  link: "bg-transparent",
} satisfies Record<Variant, string>;
// 各变体的前景：文字 className + 转圈 / 图标取的同一 token（imperative 侧），并排写死在一张表里——
// 同一颗按钮里转圈、图标与文字同色，改色只改这一行。
const VARIANT_FOREGROUND = {
  primary: { text: "text-primary-foreground", token: "primaryForeground" },
  // 填充面（long/short）上的字走**独立**的 `on-fill` token，白字、不随主题变（SIGLA-1573）。此前 buy 吃
  // `primary-foreground`（primary 面前景，dark 是深字）、sell 吃 `foreground`（画布前景，逐档翻转），同一行的
  // Buy / Sell 因此一白一黑、且两档互换（SIGLA-548 ②）。
  buy: { text: "text-on-fill", token: "onFill" },
  sell: { text: "text-on-fill", token: "onFill" },
  outcomeYes: { text: "text-on-fill", token: "onFill" },
  outcomeNo: { text: "text-on-fill", token: "onFill" },
  secondary: { text: "text-foreground", token: "foreground" },
  outline: { text: "text-foreground", token: "foreground" },
  // 纯文字动作 = iOS 的 tinted 文字按钮：强调色 `--info`（ADR-0203 决策 4），主操作填充仍是中性 `--primary`
  ghost: { text: "text-info", token: "info" },
  destructive: { text: "text-short", token: "short" },
  link: { text: "text-info", token: "info" },
} satisfies Record<Variant, { readonly text: string; readonly token: keyof ThemePalette }>;

// 固定高（非 padding 撑高）：副标两行内容按钮不许比单行版本更高。高取 iOS `controlSize` 三档实测值
// （`BUTTON_SIZE_HEIGHT`，生成自 design-tokens），走 style 而非 `h-[…]` 类——34.33 这类小数只有一个出处。
// 形状一律胶囊（ADR-0203 决策 5）；横向 padding 三档统一 12px。
// 🔒 横向 padding 写任意值 px，不用 `px-3` 这类 rem 刻度：NativeWind 默认 `inlineRem = 14`（ADR-0121 裁决不改）。
// 纯文字档（ghost / link）不吃横向 padding（文字动作要与上下文对齐），只保留同档高度。
const SIZE_PAD_X = "px-[12px]";
// 纯文字档没有横向内边距，四周至少补 8pt 触达面（替掉迁移前各调用点手写的 `hitSlop={8}`）；其余按档补到 44。
const TEXT_ONLY_HIT_SLOP = 8;
// 图标与文案的间距、图标边长按档走（小档收紧）。
const SIZE_GAP: Record<Size, string> = {
  small: "gap-[4px]",
  regular: "gap-[6px]",
  large: "gap-[8px]",
};
const SIZE_ICON: Record<Size, number> = { small: 12, regular: 16, large: 18 };
// 按钮内文字仍走现行字阶（ADR-0186 不动）。
const SIZE_TEXT: Record<Size, string> = {
  small: "text-label",
  regular: "text-body",
  large: "text-title",
};

/**
 * children 里有没有**盒子**（`View`）。
 *
 * 按钮的文字样式挂在外层 `Text` 上、由 RN 的 Text 继承发下去；但盒子塞进 `Text` 就成了 inline view
 * ——容器的 `flex-row gap-2` 落空、尺寸要靠 RN 自己量。故「图标 + 文案」这类
 * 自带排版的 children 原样渲染，由调用点自己给文字样式（现状即如此）；其余（字符串、`<Trans>`
 * 渲染出的默认组件、`<Text>`）一律套外层 Text。
 *
 * icon 不在名单里是刻意的：嵌进外层 `Text` 的 `Icon` 在 Android 是带字形的 `Text`、在 iOS 是 SF Symbol 的
 * inline view（RN 支持 Text 内嵌 View），两端都随文案一行排版，不需要整块让出 Text。
 */
function labelBlock(
  children: ReactNode,
  textClassName: string,
  sub: string | null | undefined,
  dimmed: boolean | undefined,
  variant: Variant,
): ReactNode {
  if (Children.count(children) === 0 && (sub == null || sub === "")) return null;
  const main =
    Children.count(children) === 0 ? null : hasBoxChild(children) ? (
      children
    ) : (
      <Text className={textClassName}>{children}</Text>
    );
  if (sub == null || sub === "") return main;
  const subClassName = `font-mono-medium text-caption leading-[14px] ${dimmed ? "text-disabled-text" : VARIANT_FOREGROUND[variant].text}`;
  return (
    <View className="items-center gap-[1px]">
      {main}
      <Text className={subClassName}>{sub}</Text>
    </View>
  );
}

function hasBoxChild(children: ReactNode): boolean {
  return Children.toArray(children).some((child) => {
    if (!isValidElement(child)) return false;
    if (child.type === View) return true;
    if (child.type === Fragment)
      return hasBoxChild((child.props as { readonly children?: ReactNode }).children);
    return false;
  });
}

export function Button({
  children,
  onPress,
  onPressIn,
  onPressOut,
  variant = "primary",
  size = "large",
  leftIcon,
  rightIcon,
  full,
  disabled,
  loading,
  className,
  style,
  testID,
  accessibilityLabel,
  sub,
}: ButtonProps) {
  const colors = useThemeColors();
  // loading 压过 disabled 的视觉：在途按钮保持变体本色，只是按不动。
  const dimmed = disabled && !loading;
  const inert = Boolean(disabled || loading);
  // disabled 只降**底**：换中性 `fill-2` 面 + 专用前景色，两档文字对底都过 AA。
  // 老写法是容器整颗 `opacity-40`，底与字一起降 ⇒ 前景对比塌到 1.7:1，而这颗按钮的文案
  // 恰恰是「告诉用户下一步该做什么」（SIGLA-548 ③）。ghost 本就是纯文字按钮，disabled 不给它
  // 长出填充面，只换字色。
  const textOnly = variant === "ghost" || variant === "link";
  const bg = dimmed ? (textOnly ? "bg-transparent" : "bg-fill-2") : VARIANT_BG[variant];
  const foreground: keyof ThemePalette = dimmed
    ? "disabledText"
    : VARIANT_FOREGROUND[variant].token;
  const iconSize = SIZE_ICON[size];
  const textClassName = `font-bold tracking-[-0.01em] ${dimmed ? "text-disabled-text" : VARIANT_FOREGROUND[variant].text} ${SIZE_TEXT[size]}`;
  // 高与胶囊圆角由档位派生，不是 prop：挂在 style 数组最后一位，调用点经 `style` 传的高 / 圆角都会被覆盖。
  const height = BUTTON_SIZE_HEIGHT[size];
  // 命中区补到 44：有填充面的按钮宽度由 padding + 文案撑开，只补高；纯文字档四周再兜 8。
  const vertical = hitSlopFor(height);
  const textSlop = Math.max(TEXT_ONLY_HIT_SLOP, vertical);
  const hitSlop = textOnly
    ? { top: textSlop, bottom: textSlop, left: textSlop, right: textSlop }
    : { top: vertical, bottom: vertical, left: 0, right: 0 };

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      disabled={inert}
      hitSlop={hitSlop}
      accessibilityState={{ disabled: inert, busy: Boolean(loading) }}
      className={`flex-row items-center justify-center ${SIZE_GAP[size]} ${bg} ${textOnly ? "" : SIZE_PAD_X} ${full ? "w-full" : ""} ${className ?? ""}`}
      style={[style, { height, borderRadius: capsule(height) }]}
    >
      {/* 元素 children（Lingui `<Trans>` 渲染的就是元素，不是字符串）也要套这层 `Text`：
          RN 的嵌套 Text 继承 color / fontSize / fontFamily，缺了它整条变体样式就丢在门外
          ——实机表现是绿底黑字 400 字重，波及 21 个同时用 `<Button>` + `<Trans>` 的文件（SIGLA-548 ①）。
          自带排版的盒子 children 除外，见 `hasBoxChild`。 */}
      {loading ? (
        <OnFillSpinner foreground={VARIANT_FOREGROUND[variant].token} />
      ) : leftIcon === undefined ? null : (
        <Icon accessible={false} name={leftIcon} size={iconSize} color={colors[foreground]} />
      )}
      {labelBlock(children, textClassName, sub, dimmed, variant)}
      {rightIcon === undefined ? null : (
        <Icon accessible={false} name={rightIcon} size={iconSize} color={colors[foreground]} />
      )}
    </Pressable>
  );
}
