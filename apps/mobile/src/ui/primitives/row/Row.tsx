// 自建原语 · 键值行（mobile-ui-kit issue 02；SIGLA-1600 扩展，ADR-0185）—— 对照 ui.jsx `Row`：label 左、value 右。
// 订单确认 / 账户摘要 / 资产详情 / 历史卡片 / 资金费 / 账户详情的「标签—数值」行全走它。
// SIGLA-1600 前各屏另有 KVRow / KV / DetailLine / SummaryLine / ConfirmRow / DetailRow* / LinkRow / DeltaRow
// 等手写版本（13 / 13.5 / 14px 混用、分隔线各接各的），已全部收回到这一份。
//
// 判据：左标签右数值 ⇒ `Row`（含账户详情那类「标签弱化、值是主体」的信息列表，可跳转时开 chevron + onPress）；
// 标签在上数值在下的统计格 ⇒ `Stat`；设置项（标签是主体、右侧是开关 / 当前选项）⇒ `SettingsRow`。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { toneClass } from "../../foundation/toneClass";
import { Icon } from "../icon/Icon";

/** 数值的语义色（ADR-0185 tone 轴子集）：不传 = 前景色；`neutral` = 三级弱化色（无值 / 恒弱化 / 不可用）。 */
export type RowTone = "long" | "short" | "warning" | "info" | "neutral";

/**
 * 尺寸档（ADR-0186 阶梯，字号 + 行距一起定）：
 * - `xs` —— label 字号、无行距：列表卡片里由 gap 堆起来的紧凑键值（History / Vault 账户卡），数值单行截断；
 * - `sm` —— body、上下 5px：确认弹窗那类长摘要（稿 `Row` 的 `dense`）；
 * - `md` —— body、上下 9px：默认，表单下的费用 / 到账摘要、详情 sheet；
 * - `lg` —— body、上下 14px：独立成列表的行（卡片里逐行分隔，与 `SettingsRow` 同高）。
 */
export type RowSize = "xs" | "sm" | "md" | "lg";

// 四档只差字号与行距：标签 / 数值的字重与配色是同一套（稿 `T.text3` = muted-foreground、数值 w600）。
const SIZE_STYLE: Record<RowSize, { readonly row: string; readonly text: string }> = {
  xs: { row: "items-baseline", text: "text-label" },
  sm: { row: "items-center py-[5px]", text: "text-body" },
  md: { row: "items-center py-[9px]", text: "text-body" },
  lg: { row: "items-center py-3.5", text: "text-body" },
};

interface RowProps {
  readonly label: ReactNode;
  /** 已格式化的数值；可以是节点（如「旧值 → 新值」）。不给 = 纯跳转行（配 `chevron` + `onPress`）。 */
  readonly value?: ReactNode;
  readonly size?: RowSize;
  readonly tone?: RowTone;
  /** 数值用 mono，默认 true；非数字内容（地址名 / 状态 / 日期）传 false 换比例字体 + tabular-nums。 */
  readonly mono?: boolean;
  /** 数值后的次要补充（如单位 / 折算），灰显。 */
  readonly sub?: ReactNode;
  /** 行顶 hair 分隔线：逐行分隔的列表里除首行外都开（条件行在后时不必算「末行」）。 */
  readonly divider?: boolean;
  /** 左右 14px 内边距：行直接放在 `Card pad="none"` / `SettingsGroup` 里、要与卡缘留白时开。 */
  readonly inset?: boolean;
  /** 数值后的附件槽（读中骨架条 / 复制钮等非文字节点）；数值本身仍走 `value`。 */
  readonly trailing?: ReactNode;
  /** 数值后的右箭头（跳转行）。 */
  readonly chevron?: boolean;
  /** 整行可点（跳转 / 打开 sheet）。给了则 `testID` 落在整行按钮上，数值派生 `${testID}-value`。 */
  readonly onPress?: () => void;
  /**
   * 测试锚点：默认落在数值节点上（值断言直接取它，不必按行文案反查）；
   * 给了 `onPress` 时落在整行按钮上（驱动点按），数值改挂 `${testID}-value`。
   */
  readonly testID?: string;
  /** 落在 `sub` 节点上的锚点——`sub` 自己承载独立语义时（如订单价值）才需要。 */
  readonly subTestID?: string;
  /** 整行按钮的读屏名（与 `onPress` 一起用）：动作不等于行文字时给（如「复制地址」）；不给则念标签 + 数值。 */
  readonly accessibilityLabel?: string;
  /** 数值的读屏名：颜色承载了语义（风险档）时补念出来，色不是唯一信道。 */
  readonly valueAccessibilityLabel?: string;
  /** 标签可点时的 a11y hint（与 onLabelPress 一起用）。 */
  readonly infoHint?: string;
  /** 只有标签可点（就地展开 / 打开释义 sheet）：标签带下划线 + ⓘ 提示可点，全仓释义标签只此一种样式。 */
  readonly onLabelPress?: () => void;
  /** 可点标签的读屏名：标签是节点（`<Trans>`）时给，字符串标签自动取标签本身。 */
  readonly labelAccessibilityLabel?: string;
  /** 落在可点标签上的锚点（与 onLabelPress 一起用）。 */
  readonly labelTestID?: string;
  /** 只收布局类（外边距 / flex）。 */
  readonly className?: string;
}

export function Row({
  label,
  value,
  size = "md",
  tone,
  mono = true,
  sub,
  divider = false,
  inset = false,
  trailing,
  chevron = false,
  onPress,
  testID,
  subTestID,
  accessibilityLabel,
  valueAccessibilityLabel,
  infoHint,
  onLabelPress,
  labelAccessibilityLabel,
  labelTestID,
  className,
}: RowProps) {
  const colors = useThemeColors();
  const style = SIZE_STYLE[size];
  const pressable = onPress !== undefined;
  const valueTestID = pressable && testID !== undefined ? `${testID}-value` : testID;
  const rowClassName = `flex-row justify-between gap-3 ${style.row}${inset ? " px-3.5" : ""}${divider ? " border-t border-hair" : ""} ${className ?? ""}`;

  const labelText = (
    <Text
      className={`shrink-0 font-medium text-muted-foreground ${style.text}${onLabelPress === undefined ? "" : " underline"}`}
    >
      {label}
    </Text>
  );
  const valueText =
    value === undefined ? null : (
      <Text
        testID={valueTestID}
        accessibilityLabel={valueAccessibilityLabel}
        numberOfLines={size === "xs" ? 1 : undefined}
        className={`shrink text-right ${style.text} ${mono ? "font-mono-semibold" : "font-semibold tabular-nums"} ${toneClass(tone)}`}
      >
        {/* 无 sub 时子级就是数值本身（不混入 `false` 占位），读值方按单一子级取即可。 */}
        {sub == null
          ? value
          : [
              value,
              <Text key="sub" testID={subTestID} className="font-normal text-text-3">
                {" "}
                {sub}
              </Text>,
            ]}
      </Text>
    );

  const content = (
    <>
      {/* 长数值（如 Scale 首末腿的「量 @ 价」、收款地址）在窄面板里必须换行，不能溢出行外被裁掉：
          标签保持原尺寸，数值可收缩。短数值不受影响——收缩只在真的放不下时才发生。 */}
      {onLabelPress === undefined ? (
        labelText
      ) : (
        <Pressable
          testID={labelTestID}
          accessibilityRole="button"
          accessibilityLabel={
            labelAccessibilityLabel ?? (typeof label === "string" ? label : undefined)
          }
          accessibilityHint={infoHint}
          onPress={onLabelPress}
          hitSlop={8}
          className="shrink-0 flex-row items-center gap-0.5"
        >
          {labelText}
          <Icon
            name="information-circle-outline"
            size={12}
            color={colors.mutedForeground}
            accessible={false}
          />
        </Pressable>
      )}
      {trailing === undefined && !chevron ? (
        valueText
      ) : (
        <View className="shrink flex-row items-center gap-1.5">
          {valueText}
          {trailing}
          {chevron && <Icon name="chevron-forward" size={16} color={colors.text3} />}
        </View>
      )}
    </>
  );

  if (pressable) {
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        className={`${rowClassName} active:opacity-60`}
      >
        {content}
      </Pressable>
    );
  }
  return <View className={rowClassName}>{content}</View>;
}
