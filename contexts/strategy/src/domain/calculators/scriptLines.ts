import type { ScriptIssue } from "../signal/scriptError";

// 源码按行展开，并把保存时静态校验的问题挂到所在行（SIGLA-1881 / SIGLA-1883，两壳共用）：代码区逐行渲染、出问题的行标红，
// 行下列出该行的全部问题。

export interface ScriptLine {
  /** 行号，从 1 起。 */
  readonly number: number;
  readonly text: string;
  /** 这一行的问题，按列号排。 */
  readonly issues: readonly ScriptIssue[];
}

/**
 * 行号超出源码范围的问题（如文件末尾）挂到最近的一行，不丢。换行按 `\n` 切，`\r\n` 的 `\r` 去掉。
 */
export function scriptLines(source: string, issues: readonly ScriptIssue[] = []): ScriptLine[] {
  const texts = source.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  const byLine = new Map<number, ScriptIssue[]>();
  for (const issue of issues) {
    const line = Math.min(Math.max(issue.line, 1), texts.length);
    byLine.set(line, [...(byLine.get(line) ?? []), issue]);
  }
  return texts.map((text, index) => ({
    number: index + 1,
    text,
    issues: [...(byLine.get(index + 1) ?? [])].sort((a, b) => a.column - b.column),
  }));
}
