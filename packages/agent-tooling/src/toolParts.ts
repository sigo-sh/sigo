import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";

// 线程消息里 tool part 的识别与取名：`ai` 同名函数（`isToolUIPart` / `getToolName`）的零运行时依赖实现。卡片读模型经各 context 的门进 Worker
//（含不跑模型的交易执行环境），运行时引 `ai` 会把它的 gateway 依赖整个打进去；这里只引类型。

type MessagePart = UIMessage["parts"][number];

/** 静态 tool part（`tool-<name>`）或动态 tool part（`dynamic-tool`）。 */
export function isToolUIPart(part: MessagePart): part is ToolUIPart | DynamicToolUIPart {
  return part.type.startsWith("tool-") || part.type === "dynamic-tool";
}

/** tool part 的 tool 名（动态 tool 取 `toolName`，静态 tool 取 `tool-` 之后的部分）。 */
export function getToolName(part: ToolUIPart | DynamicToolUIPart): string {
  return part.type === "dynamic-tool" ? part.toolName : part.type.split("-").slice(1).join("-");
}
