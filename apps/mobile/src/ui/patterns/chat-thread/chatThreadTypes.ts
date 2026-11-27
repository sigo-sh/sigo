// 对话视图的展示形状：只描述界面要画什么，由调用方从对话记录（ADR-0012 数据层）或 fixture 映射过来。
// 与 Web `apps/web/src/ui/chat-thread.tsx` 的同名类型同形；数据层落地后收进对应 context 的契约。

/** 正文片段：字符串是普通文字，`{ code }` 是行内代码（等宽、淡底、`accent` 字）。 */
export type ChatSpan = string | { readonly code: string };

/** 工具调用行：命令（等宽）、读文件、思考（只写「思考 · N 秒」，决策 0030）。 */
export interface ChatTool {
  readonly id: string;
  readonly kind: "command" | "file" | "thinking";
  readonly label: string;
  /** 一句结果摘要；思考没有。 */
  readonly summary?: string;
  /** 已完成：结尾画 `status-done` 圆点。 */
  readonly done?: boolean;
  /** 展开后显示的原文；没有时展开只翻转箭头。 */
  readonly detail?: string;
}

export type ChatEntry =
  /** 对话切换（`/clear`、resume）处的分隔线：「新对话 · 10:12」。 */
  | {
      readonly kind: "separator";
      readonly id: string;
      readonly label: string;
      readonly time: string;
    }
  | { readonly kind: "user"; readonly id: string; readonly text: string }
  | { readonly kind: "agent"; readonly id: string; readonly spans: readonly ChatSpan[] }
  | { readonly kind: "tools"; readonly id: string; readonly tools: readonly ChatTool[] }
  /** agent 列出的一组已完成条目（票号 + 名字）。 */
  | {
      readonly kind: "checklist";
      readonly id: string;
      readonly title: string;
      readonly items: readonly { readonly id: string; readonly label: string }[];
    };
