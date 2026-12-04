// Inbox 摘要卡（决策 0036）：每行一张卡，字段与桌面摘要卡（0035）一致——状态、标题、问题或最后摘要、
// 耗时、worktree。iOS 按 IOSInbox 画板（圆角 20、内边距 14、等你处理时琥珀细环）；Android 按
// AndroidInbox 画板（Material 3：圆角 16、内边距 16、同一细环）。请求文本带「?」前缀且最多三行。
// 卡内动作（回复按键）放在正文跳转区之外的 footer：点按键不触发整卡导航。
import type { ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type AccessibilityState,
} from "react-native";

import { useMobilePlatform } from "../../../platform/theme/themeState.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { MIN_HIT_TARGET } from "../../foundation/hitTarget.ts";
import { RAD } from "../../foundation/radius.ts";

interface SummaryCardReplyKey {
  glyph: string;
  label: string;
  onPress: () => void;
  wide?: boolean;
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
}

export interface SummaryCardProps {
  /** 行首方块（SpaceTile）。 */
  leading: ReactNode;
  /** 标题元素（通常是 UnreadTitle），占满标题行剩余宽度。 */
  title: ReactNode;
  /** 状态点；iOS 放标题行，Android 放说明行。 */
  status: ReactNode;
  /** 已过时长；空串不显示。等你处理时用注意色。 */
  time: string;
  /** 问题（等你处理）或最后摘要；没有时传 null。 */
  request: string | null;
  /** 说明行前的标签（等你处理 / 出错的种类）。 */
  tag?: ReactNode;
  /** 说明行文字（worktree 目录、helper、进度、电脑）。 */
  meta: string;
  /** 等你处理：琥珀细环 + 请求加「?」并放宽到三行。 */
  attention?: boolean;
  /** 正文下方的回复按键，每键独立读屏；在跳转区之外。 */
  replyKeys?: readonly SummaryCardReplyKey[];
  replyKeysTestID?: string;
  /** 回复按键下的提示；在跳转区之外。 */
  footer?: ReactNode;
  /** 侧栏卡共用内缩与圆角，切换选中态时不移动正文。 */
  variant?: "sidebar";
  /** 右栏正在看的条目：accent 淡底。 */
  selected?: boolean;
  /** 不可用（如电脑离线）：整卡淡化。 */
  dimmed?: boolean;
  disabled?: boolean;
  onPress: () => void;
  onLongPress?: (() => void) | undefined;
  accessibilityLabel: string;
  accessibilityState?: AccessibilityState;
  accessibilityActions?: PressableProps["accessibilityActions"];
  onAccessibilityAction?: PressableProps["onAccessibilityAction"];
  /** 落在此卡正文可点区；动作键用 `${testID}-key-…` 自行命名。 */
  testID?: string;
}

export function SummaryCard({
  leading,
  title,
  status,
  time,
  request,
  tag,
  meta,
  attention = false,
  replyKeys,
  replyKeysTestID,
  footer,
  variant,
  selected = false,
  dimmed = false,
  disabled = false,
  onPress,
  onLongPress,
  accessibilityLabel,
  accessibilityState,
  accessibilityActions,
  onAccessibilityAction,
  testID,
}: SummaryCardProps) {
  const colors = useThemeColors();
  const platform = useMobilePlatform();
  const spec = styles[platform];
  const hasReplyKeys = replyKeys !== undefined && replyKeys.length > 0;
  return (
    <View
      style={[
        styles.common.card,
        spec.card,
        variant === "sidebar" && styles.sidebar.card,
        {
          backgroundColor:
            variant === "sidebar" && selected
              ? (colors.surfaceSidebar ?? colors.surfaceCanvas)
              : colors.surfaceCard,
        },
        attention && { borderColor: colors.statusAttentionRing },
        dimmed && styles.common.dimmed,
      ]}
    >
      {selected && (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            variant === "sidebar" && styles.sidebar.selection,
            { backgroundColor: colors.accentDim },
          ]}
        />
      )}
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled, selected, ...accessibilityState }}
        {...(accessibilityActions && { accessibilityActions })}
        {...(onAccessibilityAction && { onAccessibilityAction })}
        disabled={disabled}
        onPress={onPress}
        {...(onLongPress && { onLongPress })}
        style={[styles.common.press, spec.press]}
      >
        <View style={[styles.common.header, spec.header]}>
          <View style={spec.leading}>{leading}</View>
          <View style={styles.common.body}>
            <View style={styles.common.line}>
              {title}
              {platform === "ios" && status}
              {time !== "" && (
                <Text numberOfLines={1} className={timeClass(platform, attention)}>
                  {time}
                </Text>
              )}
            </View>
            <View style={styles.common.line}>
              {platform === "android" && status}
              {tag}
              <Text numberOfLines={1} className="shrink text-label text-fg-subtle">
                {meta}
              </Text>
            </View>
          </View>
        </View>
        {request && (
          <Text
            numberOfLines={attention ? 3 : 2}
            className={attention ? "text-callout text-fg" : "text-body text-fg-request"}
          >
            {attention && <Text className="font-semibold text-status-attention">{"? "}</Text>}
            {request}
          </Text>
        )}
      </Pressable>
      {(hasReplyKeys || footer !== undefined) && (
        <View style={[styles.common.footer, spec.footer]}>
          {hasReplyKeys && (
            <View
              accessibilityRole="toolbar"
              accessibilityLabel="Reply keys"
              style={styles.common.keys}
              testID={replyKeysTestID}
            >
              {replyKeys.map((key) => {
                const keyDisabled = disabled || (key.disabled ?? false);
                return (
                  <Pressable
                    key={key.label}
                    testID={key.testID}
                    accessibilityRole="button"
                    accessibilityLabel={key.label}
                    accessibilityState={{ disabled: keyDisabled, busy: key.busy ?? false }}
                    disabled={keyDisabled}
                    hitSlop={KEY_HIT_SLOP}
                    onPress={key.onPress}
                    style={[
                      styles.common.key,
                      spec.key,
                      { backgroundColor: colors.fillKey },
                      key.wide && styles.common.wideKey,
                      keyDisabled && styles.common.dimmed,
                    ]}
                  >
                    <Text className="text-body text-fg font-mono-medium">{key.glyph}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          {footer}
        </View>
      )}
    </View>
  );
}

/** 时长字号按画板：iOS label / 600，Android label / 500；等你处理用注意色。 */
function timeClass(platform: "ios" | "android", attention: boolean): string {
  const weight = platform === "ios" ? "font-semibold" : "font-medium";
  return attention
    ? `shrink-0 text-label ${weight} text-status-attention`
    : `shrink-0 text-label text-fg-subtle`;
}

// 320pt 侧栏里的普通键可略窄于 44pt，利用相邻键的 8pt 间距补足。
const KEY_HIT_SLOP = { left: 2, right: 2 };

const styles = {
  common: StyleSheet.create({
    card: {
      marginHorizontal: 16,
      marginVertical: 4,
      borderWidth: 1,
      borderColor: "transparent",
      overflow: "hidden",
    },
    press: { gap: 8 },
    header: { flexDirection: "row", alignItems: "center" },
    body: { flex: 1, minWidth: 0, gap: 1 },
    line: { flexDirection: "row", alignItems: "center", gap: 6 },
    footer: { paddingTop: 12, gap: 8 },
    keys: { flexDirection: "row", gap: 8 },
    key: {
      flex: 1,
      minWidth: 0,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 12,
    },
    wideKey: { flex: 1.2 },
    dimmed: { opacity: 0.55 },
  }),
  sidebar: StyleSheet.create({
    card: { marginHorizontal: 8, borderRadius: RAD.card, overflow: "visible" },
    selection: { borderRadius: RAD.card },
  }),
  ios: StyleSheet.create({
    card: { borderRadius: 20 },
    press: { padding: 14, gap: 8 },
    header: { gap: 10 },
    leading: {},
    key: { minHeight: MIN_HIT_TARGET },
    footer: { paddingHorizontal: 14, paddingBottom: 14 },
  }),
  android: StyleSheet.create({
    card: { borderRadius: 16 },
    press: { padding: 16, gap: 8 },
    header: { gap: 12 },
    leading: {},
    key: { minHeight: 48 },
    footer: { paddingHorizontal: 16, paddingBottom: 16 },
  }),
} as const;
