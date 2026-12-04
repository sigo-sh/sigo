// 聊天输入栏：多行输入 + 发送 / 停止二态。圆形发送键收在框内；进行中发送键让位给框外的
// 圆形停止键。外层向上从屏底色渐隐、自带底部安全区——宿主把它绝对定位贴屏底、浮在消息列表上
//（经 onLayout 量高度给列表补底距）；键盘避让仍归宿主容器。
// 纯视觉：发不发、停不停由调用方决定；空白草稿或 ready=false 时发送键禁用，输入框照常可打字。
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type TextInputProps,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { hitSlopFor } from "../../foundation/hitTarget.ts";
import { surfaceFade } from "../../foundation/surfaceFade.ts";
import { Icon } from "../../primitives/icon/Icon.tsx";

/** 无 home indicator（或键盘弹起时宿主扣掉安全区）时的最小底距。 */
const MIN_BOTTOM = 12;

/** 已选 / 已上传的附件。 */
export interface ChatComposerAttachment {
  readonly fileName: string;
  /** 右侧弱化说明：文件大小，上传中由调用方传「上传中…」。 */
  readonly detail: string;
  /** chip 下方一行：安全提示，或超限 / 失败的错误。 */
  readonly note: string;
  /** 错误态：chip 描红、提示用错误色。 */
  readonly invalid?: boolean;
  readonly onRemove: () => void;
}

/** 框内左侧附件键（不传就不显示）。 */
export interface ChatComposerAttachmentAction {
  readonly label: string;
  readonly onPress: () => void;
}

export interface ChatComposerProps {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly selection?: TextInputProps["selection"];
  readonly onSelectionChange?: TextInputProps["onSelectionChange"];
  /** 占位文字，兼读屏可访问名。 */
  readonly placeholder: string;
  readonly onSend: () => void;
  readonly onStop: () => void;
  /** 进行中：发送键换成框外的圆形停止键。 */
  readonly busy: boolean;
  /** 能发（连接已就绪）；false 时发送键置灰，输入框照常可打字。 */
  readonly ready: boolean;
  /** 允许空草稿发送。 */
  readonly allowEmptySend?: boolean;
  /** 锁住：不可编辑、不可发送，`placeholder` 由调用方换成锁住原因。 */
  readonly locked?: boolean;
  /** 只读：保留草稿原样显示，不可编辑、不可发送；用于终端已失效但仍要用户核对草稿。 */
  readonly readOnly?: boolean;
  /** 输入框上方的附件 chip；null / 不传 = 没有附件。 */
  readonly attachment?: ChatComposerAttachment | null;
  /** 输入框内的附件键；不传 = 这个输入栏不支持附件。 */
  readonly onPickUpload?: ChatComposerAttachmentAction;
  /** 需要系统手势授权的原生动作放在附件键的位置。 */
  readonly leadingAction?: ReactNode;
  /** 替换胶囊里的输入框（如技能芯片嵌进文字流）；`value` 仍是发出去的纯文本。 */
  readonly field?: ReactNode;
  /** 胶囊上方的附加区（终端页放可展开按键栏）；不传 = 没有。 */
  readonly header?: ReactNode;
  /** 胶囊里「显示 / 收起终端按键」键；不传 = 这个输入栏没有按键栏。 */
  readonly onToggleKeys?: () => void;
  /** 按键栏是否展开，只影响读屏状态和键的读屏名。 */
  readonly keysExpanded?: boolean;
  /** 正在发送 / 接管：发送键换成同尺寸转圈，并禁止重复发送。 */
  readonly sending?: boolean;
  /** 发送中读屏名；默认「正在发送」。 */
  readonly sendingLabel?: string;
  /** 输入框自动大写策略；终端输入传 `none`。 */
  readonly autoCapitalize?: TextInputProps["autoCapitalize"];
  /** 输入框自动纠错；终端输入传 false。 */
  readonly autoCorrect?: boolean;
  /** `float` 时向上渐隐的底色；默认屏底色，终端页传终端底色。 */
  readonly fadeColor?: string;
  readonly sendLabel: string;
  /** 停止键读屏名（键上不印文字）。 */
  readonly stopLabel: string;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  /** `float`（默认）：贴屏底浮在列表上，向上渐隐 + 底部安全区；`inline`：嵌在内容流里，只留胶囊。 */
  readonly placement?: "float" | "inline";
  /** 命名前缀：输入 `${testID}-input`，键 `${testID}-send` / `${testID}-stop`，附件 `${testID}-upload*`。 */
  readonly testID: string;
}

export function ChatComposer({
  value,
  onChangeText,
  selection,
  onSelectionChange,
  placeholder,
  onSend,
  onStop,
  busy,
  ready,
  allowEmptySend = false,
  locked = false,
  readOnly = false,
  attachment = null,
  onPickUpload,
  leadingAction,
  field,
  header,
  onToggleKeys,
  keysExpanded = false,
  sending = false,
  sendingLabel = "Sending",
  autoCapitalize,
  autoCorrect,
  fadeColor,
  sendLabel,
  stopLabel,
  onLayout,
  placement = "float",
  testID,
}: ChatComposerProps) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const readOnlyDraft = locked || readOnly;
  const disabled = readOnlyDraft || !ready || sending || (value.trim() === "" && !allowEmptySend);
  return (
    <View
      testID={testID}
      onLayout={onLayout}
      className={`gap-[10px] ${placement === "float" ? "px-gutter pt-[20px]" : ""}`}
      style={
        placement === "float"
          ? {
              paddingBottom: Math.max(insets.bottom, MIN_BOTTOM),
              experimental_backgroundImage: surfaceFade(
                fadeColor ?? colors.surfaceCanvas,
                "bottom",
                45,
              ),
            }
          : undefined
      }
    >
      {header}
      {attachment !== null && (
        <View testID={`${testID}-upload`} className="gap-[6px] px-[4px]">
          <View
            testID={`${testID}-upload-chip`}
            className={`h-[36px] max-w-full flex-row items-center gap-[8px] self-start rounded-full bg-surface-card pl-[12px] pr-[4px] ${
              attachment.invalid ? "border border-danger" : ""
            }`}
          >
            <Icon
              name="document-text-outline"
              size={15}
              color={attachment.invalid ? colors.danger : colors.fgSubtle}
            />
            <Text
              testID={`${testID}-upload-name`}
              numberOfLines={1}
              className="min-w-0 shrink text-body font-semibold text-fg"
            >
              {attachment.fileName}
            </Text>
            <Text testID={`${testID}-upload-detail`} className="shrink-0 text-label text-fg-subtle">
              {attachment.detail}
            </Text>
            <Pressable
              testID={`${testID}-upload-remove`}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${attachment.fileName}`}
              onPress={attachment.onRemove}
              className="h-[28px] w-[28px] shrink-0 items-center justify-center"
            >
              <Icon name="close" size={12} color={colors.fgSubtle} />
            </Pressable>
          </View>
          <Text
            testID={`${testID}-upload-note`}
            className={`text-label ${attachment.invalid ? "text-danger" : "text-fg-subtle"}`}
          >
            {attachment.note}
          </Text>
        </View>
      )}
      <View className="flex-row items-end gap-[8px]">
        <View
          testID={`${testID}-pill`}
          className="min-h-[48px] flex-1 flex-row items-end gap-[8px] rounded-[24px] bg-surface-float py-[6px] pl-[16px] pr-[6px]"
        >
          {leadingAction ??
            (onPickUpload !== undefined && (
              <Pressable
                testID={`${testID}-upload-pick`}
                accessibilityRole="button"
                accessibilityLabel={onPickUpload.label}
                onPress={onPickUpload.onPress}
                className="-ml-[10px] h-[36px] w-[36px] shrink-0 items-center justify-center"
              >
                <Icon name="add" size={22} color={colors.fg} />
              </Pressable>
            ))}
          {field ?? (
            <TextInput
              testID={`${testID}-input`}
              accessibilityLabel={placeholder}
              placeholder={placeholder}
              placeholderTextColor={colors.fgSubtle}
              selectionColor={colors.fillPrimary}
              value={locked ? "" : value}
              onChangeText={onChangeText}
              selection={selection}
              onSelectionChange={onSelectionChange}
              editable={!readOnlyDraft}
              multiline
              disableFullscreenUI
              {...(autoCapitalize !== undefined && { autoCapitalize })}
              {...(autoCorrect !== undefined && { autoCorrect })}
              className="max-h-[128px] min-h-[36px] flex-1 py-[6px] text-title font-normal text-fg"
            />
          )}
          {onToggleKeys !== undefined && (
            <Pressable
              testID={`${testID}-keys`}
              accessibilityRole="button"
              accessibilityLabel={keysExpanded ? "Hide terminal keys" : "Show terminal keys"}
              accessibilityState={{ expanded: keysExpanded, disabled: readOnlyDraft }}
              disabled={readOnlyDraft}
              onPress={onToggleKeys}
              hitSlop={hitSlopFor(36)}
              className={`h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full ${
                keysExpanded ? "bg-fill-key-active" : "active:bg-fill-regular"
              }`}
            >
              <Icon name="keypad-outline" size={19} color={colors.fgMuted} />
            </Pressable>
          )}
          {!busy && (
            <Pressable
              testID={`${testID}-send`}
              accessibilityRole="button"
              accessibilityLabel={sending ? sendingLabel : sendLabel}
              accessibilityState={disabled ? { disabled: true } : undefined}
              disabled={disabled}
              onPress={onSend}
              hitSlop={hitSlopFor(36)}
              className={`h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full ${
                disabled && !sending ? "bg-fill-strong" : "bg-fill-primary active:opacity-60"
              }`}
            >
              {sending ? (
                <ActivityIndicator color={colors.fgOnPrimary} />
              ) : (
                <Icon
                  name="arrow-up"
                  size={18}
                  color={disabled ? colors.fgDisabled : colors.fgOnPrimary}
                />
              )}
            </Pressable>
          )}
        </View>
        {busy && (
          <Pressable
            testID={`${testID}-stop`}
            accessibilityRole="button"
            accessibilityLabel={stopLabel}
            onPress={onStop}
            className="h-[48px] w-[48px] items-center justify-center rounded-full bg-fill-regular active:opacity-60"
          >
            <Icon name="stop" size={16} color={colors.fg} />
          </Pressable>
        )}
      </View>
    </View>
  );
}
