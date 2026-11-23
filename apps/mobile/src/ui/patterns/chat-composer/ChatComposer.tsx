// 聊天输入栏（SIGLA-1656；SIGLA-1673 改胶囊形态，稿 `MobileChatComposer` pill，借鉴 Grok）：多行输入 + 发送 / 停止二态。
// 胶囊是控件层：iOS 26+ 由 Liquid Glass 承担（SIGLA-1690 / ADR-0203 决策 7），iOS < 26 与 Android 退回浮起控件面
// `bg-float` 配 overlay 阴影（ADR-0195 Addendum）。圆形发送键收在框内；进行中发送键让位给框外的
// 圆形停止键（只留图标，读屏名仍用 `stopLabel`）。无顶部分隔线，外层向上从屏底色渐隐、自带底部安全区——宿主把它绝对定位贴屏底、浮在消息列表上（经
// `onLayout` 量高度给列表补底距）；键盘避让仍归宿主容器。只在 `chat` 屏型里用（渐隐色取所在屏的底色）。
// 聊天栏照惯例没有可见 label（`TextareaField` 的上方 label 盒在这里是噪音），`placeholder` 同时充当读屏可访问名
//（同 `SearchField`）。纯视觉：发不发、停不停由调用方决定；空白草稿或 `ready=false`（未连上）时发送键禁用，
// 输入框照常可打字。`locked`（稿 `mobile-bot-chat` · `allowance=exhausted`）：输入框不可编辑、发送键禁用，
// 占位换成调用方给的「何时恢复」——草稿仍在调用方手里，锁住期间不显示。
// `placement="inline"`（SIGLA-1953 Bot 访客首页）：嵌在页面内容流里，不渐隐、不带底部安全区与外边距，胶囊照旧。
// 附件上传（SIGLA-2211，稿 `MobileChatComposer` · attachment = none / attached / tooLarge）：框内左侧附件键 →
// 输入框上方出附件 chip（图标 + 名字 + 大小或「Uploading…」+ 移除）+ 一行提示；超限 / 失败时 chip 描红、提示换错误色。
// 文案由调用方给（安全提示与错误码映射归业务壳），这里只管形状与交互。
import type { ReactNode } from "react";
import { Platform, Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { useThemeElevation } from "../../../platform/theme/useThemeElevation";
import { supportsLiquidGlass } from "../../foundation/liquidGlass";
import { surfaceFade } from "../../foundation/surfaceFade";
import { GlassBackdrop } from "../../primitives/glass-backdrop/GlassBackdrop";
import { Icon } from "../../primitives/icon/Icon";
import { Input } from "../../primitives/input/Input";

/** 无 home indicator（或键盘弹起时宿主扣掉安全区）时的最小底距。 */
const MIN_BOTTOM = 12;
/** 胶囊圆角 = 最小高 48 的一半；多行长高后仍是 24（不随高度变成 h/2），玻璃形状跟它走。 */
const PILL_RADIUS = 24;

/** 已选 / 已上传的附件（`attachment = attached | tooLarge`）。 */
export interface ChatComposerAttachment {
  readonly fileName: string;
  /** 右侧弱化说明：文件大小，上传中由调用方传「Uploading…」。 */
  readonly detail: string;
  /** chip 下方一行：安全提示，或超限 / 失败的错误。 */
  readonly note: string;
  /** 错误态（超限 / 上传失败）：chip 描红、提示用 short 色。 */
  readonly invalid?: boolean;
  readonly onRemove: () => void;
}

/** 框内左侧附件键（`onPickUpload` 不传就不显示）。 */
export interface ChatComposerAttachmentAction {
  /** 读屏名（无可见文字）。 */
  readonly label: string;
  readonly onPress: () => void;
}

export interface ChatComposerProps {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  /** 占位文字，兼读屏可访问名。 */
  readonly placeholder: string;
  readonly onSend: () => void;
  readonly onStop: () => void;
  /** 进行中：发送键换成框外的圆形停止键（只有图标）。 */
  readonly busy: boolean;
  /** 能发（连接已就绪）；false 时发送键置灰，输入框照常可打字。 */
  readonly ready: boolean;
  /** 允许空草稿发送（私信纯图片消息，SIGLA-2144）。 */
  readonly allowEmptySend?: boolean;
  /** 锁住：不可编辑、不可发送，`placeholder` 由调用方换成锁住原因（如托管额度耗尽）。 */
  readonly locked?: boolean;
  /** 输入框上方的附件 chip；null / 不传 = 没有附件。 */
  readonly attachment?: ChatComposerAttachment | null;
  /** 输入框内的附件键；不传 = 这个输入栏不支持附件（私信另有自己的附图入口）。 */
  readonly onPickUpload?: ChatComposerAttachmentAction;
  /**
   * 替换胶囊里的输入框（技能芯片嵌进文字流）。`value` 仍是发出去的纯文本，用来决定发送键。
   */
  readonly field?: ReactNode;
  readonly sendLabel: string;
  /** 停止键读屏名（键上不印文字）。 */
  readonly stopLabel: string;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  /** `float`（默认）：贴屏底浮在列表上，向上渐隐 + 底部安全区；`inline`：嵌在内容流里，只留胶囊。 */
  readonly placement?: "float" | "inline";
  /** 命名前缀：输入 `${testID}-input`，键 `${testID}-send` / `${testID}-stop`，附件 `${testID}-upload*` / `${testID}-upload-pick`。 */
  readonly testID: string;
}

export function ChatComposer({
  value,
  onChangeText,
  placeholder,
  onSend,
  onStop,
  busy,
  ready,
  allowEmptySend = false,
  locked = false,
  attachment = null,
  onPickUpload,
  field,
  sendLabel,
  stopLabel,
  onLayout,
  placement = "float",
  testID,
}: ChatComposerProps) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const elevation = useThemeElevation();
  const disabled = locked || !ready || (value.trim() === "" && !allowEmptySend);
  const glass = supportsLiquidGlass(Platform);
  return (
    <View
      testID={testID}
      onLayout={onLayout}
      // 度量照稿写 px（NativeWind inlineRem=14，rem 档会缩一圈）
      className={`gap-[10px] ${placement === "float" ? "px-gutter pt-[20px]" : ""}`}
      style={
        placement === "float"
          ? {
              paddingBottom: Math.max(insets.bottom, MIN_BOTTOM),
              experimental_backgroundImage: surfaceFade(colors.background, "bottom", 45),
            }
          : undefined
      }
    >
      {attachment !== null && (
        <View testID={`${testID}-upload`} className="gap-[6px] px-[4px]">
          <View
            testID={`${testID}-upload-chip`}
            className={`h-[36px] max-w-full flex-row items-center gap-[8px] self-start rounded-full bg-card pr-[4px] pl-[12px] ${
              attachment.invalid ? "border border-short" : ""
            }`}
          >
            <Icon
              name="document-text-outline"
              size={15}
              color={attachment.invalid ? colors.short : colors.text3}
            />
            <Text
              testID={`${testID}-upload-name`}
              numberOfLines={1}
              className="min-w-0 shrink text-body font-semibold text-foreground"
            >
              {attachment.fileName}
            </Text>
            <Text testID={`${testID}-upload-detail`} className="shrink-0 text-label text-text-3">
              {attachment.detail}
            </Text>
            <Pressable
              testID={`${testID}-upload-remove`}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${attachment.fileName}`}
              onPress={attachment.onRemove}
              className="h-[28px] w-[28px] shrink-0 items-center justify-center"
            >
              <Icon name="close" size={12} color={colors.text3} />
            </Pressable>
          </View>
          <Text
            testID={`${testID}-upload-note`}
            className={`text-label ${attachment.invalid ? "text-short" : "text-text-3"}`}
          >
            {attachment.note}
          </Text>
        </View>
      )}
      <View className="flex-row items-end gap-[8px]">
        <View
          testID={`${testID}-pill`}
          // radius-exempt: 胶囊圆角 24 = 最小高 48 的一半，稿 `MobileChatComposer` pill
          className={`min-h-[48px] flex-1 flex-row items-end gap-[8px] rounded-[24px] py-[6px] pl-[16px] pr-[6px] ${glass ? "" : "bg-float"}`}
          style={glass ? undefined : { boxShadow: elevation.overlay }}
        >
          {glass && <GlassBackdrop shape={{ cornerRadius: PILL_RADIUS }} />}
          {onPickUpload !== undefined && (
            <Pressable
              testID={`${testID}-upload-pick`}
              accessibilityRole="button"
              accessibilityLabel={onPickUpload.label}
              onPress={onPickUpload.onPress}
              className="-ml-[10px] h-[36px] w-[36px] shrink-0 items-center justify-center"
            >
              {/* 裸加号，对齐 Grok / Claude 输入栏：圆环加号在胶囊里像一枚徽章。 */}
              <Icon name="add" size={22} color={colors.foreground} />
            </Pressable>
          )}
          {field ?? (
            <Input
              testID={`${testID}-input`}
              accessibilityLabel={placeholder}
              placeholder={placeholder}
              value={locked ? "" : value}
              onChangeText={onChangeText}
              editable={!locked}
              multiline
              // 跟气泡同档 `text-title`（16）。`text-body`（14）比 Grok 输入栏和发出去的气泡都小一档。
              // `font-normal` 锁 Hanken，避免 TextInput 落回系统字体。padding 收到 6，让 21 的行高仍落在 36 的键高里。
              className="max-h-[128px] min-h-[36px] flex-1 py-[6px] font-normal text-title text-foreground"
            />
          )}
          {!busy && (
            <Pressable
              testID={`${testID}-send`}
              accessibilityRole="button"
              accessibilityLabel={sendLabel}
              accessibilityState={disabled ? { disabled: true } : undefined}
              disabled={disabled}
              onPress={onSend}
              className={`h-[36px] w-[36px] items-center justify-center rounded-full ${disabled ? "bg-fill" : "bg-primary active:opacity-60"}`}
            >
              <Icon
                name="arrow-up"
                size={18}
                color={disabled ? colors.disabledText : colors.primaryForeground}
              />
            </Pressable>
          )}
        </View>
        {busy && (
          <Pressable
            testID={`${testID}-stop`}
            accessibilityRole="button"
            accessibilityLabel={stopLabel}
            onPress={onStop}
            // 与胶囊最小高 48 同高，单行时和输入框齐平；只留暂停方块。
            className="h-[48px] w-[48px] items-center justify-center rounded-full bg-fill-2 active:opacity-60"
          >
            <Icon name="stop" size={16} color={colors.foreground} />
          </Pressable>
        )}
      </View>
    </View>
  );
}
