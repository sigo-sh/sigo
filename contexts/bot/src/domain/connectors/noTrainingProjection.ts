import { getToolName, isToolUIPart, type UIMessage } from "ai";

import { NO_TRAINING_WITHHELD_TEXT } from "@sigla/agent-tooling";

// 投影兜底（ADR-0299 §5 第 3 条，SIGLA-2397）：这次模型调用用的不是不训练的模型时，上下文里的不可训练内容换成占位——
// `no_training` connector 的 tool part（入参与输出都换：写 tool 的入参可能抄了对方内容），以及读过它的 Run 的助手正文。
// 所有者中途把模型换成 DeepSeek，旧日程也不会送过去。只改这次发给模型的投影，线程本身不动；助手正文这一项不传递（同 ADR-0242
// `custom_context`：传递会让整条线程永久受限）。纯函数，排在污染扫描之后、`convertToModelMessages` 之前。

export interface NoTrainingWithholding {
  /** 这个 tool 属于 `dataUse: "no_training"` 的 connector。 */
  readonly isNoTrainingTool: (toolName: string) => boolean;
  /**
   * 读过不可训练内容的 Run 的产出消息 id（按 Run 的 tool 调用与污染来源判）：这些消息的助手正文换占位。同一条消息里有 no_training tool part 的
   * 另外自动算上。
   */
  readonly withheldMessageIds: ReadonlySet<string>;
  /**
   * 正文被换占位的消息里，这些 tool 的 part 也换（ADR-0307 §7.6 不变量 2，SIGLA-2490）：`read_skill` 读到的不可训练 skill 版本——读的那次
   * 是不训练的模型、后来换了模型，旧的 tool 结果也不送出去。缺省没有。
   */
  readonly isWithheldInWithheldMessages?: (toolName: string) => boolean;
}

/** 换完的投影 + 有没有换（没换回原数组，调用方据此决定要不要自己转换）。 */
export function withholdNoTrainingContent(
  messages: readonly UIMessage[],
  withholding: NoTrainingWithholding,
): { readonly messages: UIMessage[]; readonly changed: boolean } {
  let changed = false;
  const projected = messages.map((message): UIMessage => {
    if (message.role !== "assistant") return message;
    // 同一条回复里调过 no_training tool：这条回复的正文就是读过它的 Run 写的（不靠污染位——只有结构化字段的读不打污染）
    const withheldText =
      withholding.withheldMessageIds.has(message.id) ||
      message.parts.some(
        (part) => isToolUIPart(part) && withholding.isNoTrainingTool(getToolName(part)),
      );
    let touched = false;
    const parts = message.parts.map((part): UIMessage["parts"][number] => {
      if (withheldText && part.type === "text") {
        touched = true;
        return { ...part, text: NO_TRAINING_WITHHELD_TEXT };
      }
      if (withheldText && part.type === "reasoning") {
        touched = true;
        return { ...part, text: NO_TRAINING_WITHHELD_TEXT };
      }
      if (!isToolUIPart(part)) return part;
      const name = getToolName(part);
      const withheldTool =
        withholding.isNoTrainingTool(name) ||
        (withheldText && withholding.isWithheldInWithheldMessages?.(name) === true);
      if (!withheldTool) return part;
      touched = true;
      switch (part.state) {
        case "output-available":
          return { ...part, input: {}, output: NO_TRAINING_WITHHELD_TEXT };
        case "output-error":
          return { ...part, input: {}, errorText: NO_TRAINING_WITHHELD_TEXT };
        default:
          return { ...part, input: {} };
      }
    });
    if (!touched) return message;
    changed = true;
    return { ...message, parts };
  });
  return { messages: changed ? projected : [...messages], changed };
}
