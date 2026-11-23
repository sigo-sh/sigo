// 只读代码逐行（行号栏 + 横滑，注释行弱化，校验问题行标红底）：策略代码弹窗与观察点库的 View code 共用（SIG-211 上提）。
import type { ScriptIssue } from "@sigla/strategy";
import { scriptLines } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";

import { isComment } from "./codeComment";

export function CodeLines({
  source,
  issues,
}: {
  readonly source: string;
  readonly issues?: readonly ScriptIssue[];
}) {
  const lines = scriptLines(source, issues);
  return (
    <div className="text-label min-w-max py-2 pr-4 font-mono leading-5">
      {lines.map((line) => {
        const flagged = line.issues.length > 0;
        return (
          <div key={line.number} className={cn("flex", flagged && "bg-destructive/10")}>
            <span
              className={cn(
                "w-10 shrink-0 pr-3 text-right select-none",
                flagged ? "text-foreground" : "text-text-3",
              )}
            >
              {line.number}
            </span>
            <span className={cn("whitespace-pre", isComment(line.text) && "text-muted-foreground")}>
              {line.text === "" ? " " : line.text}
            </span>
          </div>
        );
      })}
    </div>
  );
}
