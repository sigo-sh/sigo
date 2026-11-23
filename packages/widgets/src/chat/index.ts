// `@sigla/widgets/chat`：web 统一聊天界面（ADR-0365 §4）。只依赖 `@sigla/chat-kernel` 与 uikit，不 import 任何 context；
// 卡片渲染器由壳按 kind 注册进 `CardSlot`，附件 / 编辑器 / 来源文案经插槽注入。
export { Bubble } from "./Bubble";
export { CardSlot, ChatCardRegistryProvider } from "./CardSlot";
export type { ChatCardRegistry, ChatCardRenderer } from "./CardSlot";
export { ChatSurface } from "./ChatSurface";
export { Composer } from "./Composer";
export type { ComposerUpload } from "./Composer";
export { ComposerInput } from "./ComposerInput";
export type { ComposerInputHandle } from "./ComposerInput";
export { TriggerPicker } from "./TriggerPicker";
export type { TriggerPickerOption } from "./TriggerPicker";
export { chatTimeMarkLabel } from "@sigla/chat-kernel";
export { DateDivider } from "./DateDivider";
export { InlineEditor } from "./InlineEditor";
export { MessageActions } from "./MessageActions";
export type { MessageActionLabels } from "./MessageActions";
export { MessageRow } from "./MessageRow";
export type { MessageRowLabels, MessageRowProps } from "./MessageRow";
export { ReactionBar } from "./ReactionBar";
export { ReplyPreview, ReplyQuote } from "./ReplyPreview";
export { RichText } from "./RichText";
export type { RichTextProps } from "./RichText";
