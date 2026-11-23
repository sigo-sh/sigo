// 组合件 · 带底色提示框（SIGLA-1598，ADR-0185）—— 风险披露 / 阻断说明 / 不可用说明 / 轻提示共用一份。
// 此前约 20 处手写：危险色两种底（`bg-short/10` 与 `bg-short-wash`）、三档圆角（card / lg / md）、
// 字号 caption / label / body 混用，标题与正文的间距各屏不同。
//
// 判据：输入框下的一行红字 ⇒ `FieldError`；可重试的读失败 ⇒ `StatePanel` / `DegradedNotice`；
// 点进去处理的整块入口卡不是提示框（如首页 `BackupHomeNotice`），别套本件。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

import type { ThemePalette } from "../../../platform/theme/palette";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { IconName } from "../../foundation/iconName";
import { Button } from "../../primitives/button/Button";
import { IconButton } from "../../primitives/icon-button/IconButton";
import { Icon } from "../../primitives/icon/Icon";

/**
 * tone 一并决定底色、文字色与图标（危险色只此一种写法）：
 * - `short` —— 危险 / 阻断（下架、不可切换、亏损风险）；
 * - `warning` —— 需要留意但不阻断（激进限价、追价只在前台运行、备份提醒）；
 * - `info` —— 中性说明里要「一眼看出是提示」的（ADR-0118：提示用 info，不用已改成中性的 primary）；
 * - `neutral` —— 弱化说明（不可用 / 截断提示）。底是半透明 `fill-2`，页面底与卡片上都显形。
 */
export type CalloutTone = "short" | "warning" | "info" | "neutral";

/** 字号档（ADR-0186）：`sm` = label（sheet / 票据 / 屏内条带，默认）· `md` = body（钱包 / 账户全屏流程）。 */
type CalloutSize = "sm" | "md";

/** 底部一行里的右侧小号 surface 按钮（稿 `MobileCallout` 的 `action`，如防突袭横幅的 Turn off，SIGLA-2334）。 */
export interface CalloutAction {
  readonly label: string;
  readonly onPress: () => void;
  readonly loading?: boolean;
  readonly testID?: string;
}

/** tone → 底色 / 文字色 / 图标字形 / 图标主题色，一张表（加 tone 只改这一处）。 */
const TONE_STYLE: Record<
  CalloutTone,
  {
    readonly bg: string;
    readonly text: string;
    readonly icon: IconName;
    readonly iconColor: keyof ThemePalette;
  }
> = {
  short: {
    bg: "bg-short-wash",
    text: "text-short",
    icon: "alert-circle-outline",
    iconColor: "short",
  },
  warning: {
    bg: "bg-warning/10",
    text: "text-warning",
    icon: "warning-outline",
    iconColor: "warning",
  },
  info: {
    bg: "bg-info/10",
    text: "text-info",
    icon: "information-circle-outline",
    iconColor: "info",
  },
  neutral: {
    bg: "bg-fill-2",
    text: "text-muted-foreground",
    icon: "information-circle-outline",
    iconColor: "text3",
  },
};
const SIZE_TEXT: Record<CalloutSize, string> = {
  sm: "text-label",
  md: "text-body",
};
/** 图标槽高 = 首行行高（label 16 / body 18），图标与第一行文字垂直居中，多行时仍贴顶。 */
const SIZE_ICON_SLOT: Record<CalloutSize, string> = {
  sm: "h-4",
  md: "h-[18px]",
};

type CalloutDismissProps =
  | { readonly onDismiss?: undefined; readonly dismissLabel?: undefined }
  /** 传入即右上角带关闭 ×；纯图标按钮，读屏名必填。 */
  | { readonly onDismiss: () => void; readonly dismissLabel: string };

type CalloutProps = CalloutDismissProps & {
  readonly tone: CalloutTone;
  /** 加粗首行（同色同字号，层级靠字重）。 */
  readonly title?: ReactNode;
  /** 正文（字符串 / `<Trans>` / 内嵌 `<Text>` 链接均可），包在一个 `Text` 里继承 tone 文字色与字号。 */
  readonly children?: ReactNode;
  /** 正文下方的非文字内容（如带技术详情的 `PresentationErrorText`），原样渲染。 */
  readonly footer?: ReactNode;
  /** 底部一行右侧的动作钮；与 `footer` 同一行（footer 在左、按钮在右）。 */
  readonly action?: CalloutAction;
  readonly size?: CalloutSize;
  /** 左侧 16px tone 图标。默认开；屏稿明确不画图标时传 `false`。 */
  readonly icon?: boolean;
  /** 文字对齐；默认左对齐，独立居中的一句说明用 `center`。 */
  readonly align?: "start" | "center";
  /** 出现即播报（iOS alert 角色 + Android polite live region）：条件出现的风险 / 阻断说明用。 */
  readonly alert?: boolean;
  /** 落在根节点；关闭按钮派生 `${testID}-dismiss`。 */
  readonly testID?: string;
  /** 只收布局类（外边距 / 宽度），不覆盖颜色、字号、圆角与内边距。 */
  readonly className?: string;
};

export function Callout({
  tone,
  title,
  children,
  footer,
  action,
  size = "sm",
  icon = true,
  align = "start",
  alert = false,
  onDismiss,
  dismissLabel,
  testID,
  className,
}: CalloutProps) {
  const colors = useThemeColors();
  const style = TONE_STYLE[tone];
  const text = `${SIZE_TEXT[size]} ${style.text} ${align === "center" ? "text-center" : ""}`;
  return (
    <View
      testID={testID}
      accessibilityRole={alert ? "alert" : undefined}
      accessibilityLiveRegion={alert ? "polite" : undefined}
      className={`flex-row items-start gap-2 rounded-card py-2.5 pl-3 ${onDismiss === undefined ? "pr-3" : "pr-1"} ${style.bg} ${className ?? ""}`}
    >
      {icon && (
        <View className={`justify-center ${SIZE_ICON_SLOT[size]}`}>
          <Icon name={style.icon} size={16} color={colors[style.iconColor]} />
        </View>
      )}
      <View className="min-w-0 flex-1">
        {title !== undefined && <Text className={`font-bold ${text}`}>{title}</Text>}
        {children !== undefined && (
          <Text className={`font-normal ${title === undefined ? "" : "mt-1"} ${text}`}>
            {children}
          </Text>
        )}
        {action === undefined ? (
          footer !== undefined && <View className="mt-1">{footer}</View>
        ) : (
          <View className="mt-1 flex-row items-center gap-2">
            <View className="min-w-0 flex-1">{footer}</View>
            <Button
              variant="secondary"
              size="small"
              loading={action.loading}
              testID={action.testID}
              onPress={action.onPress}
            >
              {action.label}
            </Button>
          </View>
        )}
      </View>
      {onDismiss !== undefined && (
        <View className="-my-1.5">
          <IconButton
            name="close"
            size={28}
            accessibilityLabel={dismissLabel}
            testID={testID === undefined ? undefined : `${testID}-dismiss`}
            onPress={onDismiss}
          />
        </View>
      )}
    </View>
  );
}
