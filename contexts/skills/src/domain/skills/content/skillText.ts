// Skill 文本卫生与计数（ADR-0307 §2）：纯函数，`skillRules` 与透传字段共用（拆出来免得循环依赖）。

/** 字符数一律按码点计（emoji / CJK 与所有者看到的一致）。 */
export function skillTextLength(text: string): number {
  return [...text].length;
}

export type SkillTextIssue = "contains_nul" | "invalid_utf8";

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * 文本卫生（ADR-0307 §2）：拒 NUL、拒非良构 UTF-16（落 UTF-8 时无法编码的孤立代理项 = 非 UTF-8）；换行统一 LF，Unicode 统一 NFC。
 * 返回规范化后的文本，或拒收原因。
 */
export function normalizeSkillText(
  raw: string,
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly issue: SkillTextIssue } {
  if (raw.includes("\u0000")) return { ok: false, issue: "contains_nul" };
  if (LONE_SURROGATE.test(raw)) return { ok: false, issue: "invalid_utf8" };
  return { ok: true, text: raw.replace(/\r\n?/g, "\n").normalize("NFC") };
}
