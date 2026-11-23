// 规则句子的渲染（SIG-210）：观察点名中等字重，数值加粗等宽数字，其余是普通字。
import { cn } from "@sigla/uikit";

import type { SentenceLine, SentencePart } from "./ruleSentence";

export function SentenceParts({ parts }: { readonly parts: readonly SentencePart[] }) {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1">
      {parts.map((part, index) => (
        <span
          // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- 句段是派生的纯文本片段、没有 ID，位置即身份
          key={index}
          className={cn(
            part.kind === "word" && "text-muted-foreground",
            part.kind === "observation" && "text-foreground font-medium",
            part.kind === "value" && "text-foreground font-semibold tabular-nums",
          )}
        >
          {part.text}
        </span>
      ))}
    </span>
  );
}

/** 条件行：行首连接词占一列，子组按层级缩进并在左缘画发丝线。 */
export function SentenceLines({ lines }: { readonly lines: readonly SentenceLine[] }) {
  return (
    <div className="flex flex-col gap-1">
      {lines.map((line, index) => (
        <div
          // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- 句子行由条件树逐次派生、没有 ID，整列随草稿重算，位置即身份
          key={index}
          className={cn(
            "flex min-w-0 items-baseline gap-2",
            line.depth > 0 && "border-border border-l-2 pl-3",
          )}
          style={line.depth > 1 ? { marginLeft: `${(line.depth - 1) * 16}px` } : undefined}
        >
          <span className="text-muted-foreground w-10 shrink-0">{line.lead ?? ""}</span>
          <SentenceParts parts={line.parts} />
        </div>
      ))}
    </div>
  );
}
