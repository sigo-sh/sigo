import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { SUPPORTED_LOCALES } from "@sigla/i18n-locales";

// SIGLA-780：pill 文案的宽度闸。两颗 pill 均分「屏宽 − 盘口 152 − 边距」那一列，375pt 机型下每颗
// 文字区只剩 ~62pt（(375−32−152−12−6)/2 − px-1 8 − chevron 12 − gap 4）。组件恒单行截断，所以
// 超长译文不会撑坏布局，只会被悄悄截成「Изолиро…」——这里在译文落地时就拦下。
//
// 量法（Hanken Grotesk Bold / 回退 SF Pro Bold，12px）：最宽的 Latin 译文「Cruzado」46pt，
// 西里尔「Изолир.」46pt，旧 ru「Изолированный」93pt（必截断）。西里尔字均宽 ~7.2pt ⇒ 62pt 预算
// 折成 8 个字符是保守上限，Latin / CJK 都在其内。

const MAX_PILL_LABEL_CHARS = 8;

/** pill 里印的两条文案：`Cross` 用通用条目，`Isolated` 用 pill 专用短形态。 */
const PILL_MESSAGES: readonly { context?: string; id: string }[] = [
  { id: "Cross" },
  { context: "margin-mode-pill", id: "Isolated" },
];

function catalogEntry(po: string, message: { context?: string; id: string }): string {
  const ctxLine = message.context === undefined ? "" : `msgctxt "${message.context}"\n`;
  // 无 context 的条目前面不能紧挨 msgctxt，否则会误命中带 context 的同 id 条目。
  const guard = message.context === undefined ? '(?<!msgctxt "[^"]*"\\n)' : "";
  const match = new RegExp(`${guard}^${ctxLine}msgid "${message.id}"\\nmsgstr "(.*)"$`, "m").exec(
    po,
  );
  if (match === null) throw new Error(`catalog 缺 ${message.context ?? ""}|${message.id}`);
  // 未译（空 msgstr）运行时回退源文案。
  return match[1] === "" ? message.id : (match[1] as string);
}

describe("LeverageMarginPills 文案宽度预算", () => {
  it.each(SUPPORTED_LOCALES)("%s 的 pill 文案不超过 375pt 预算", (locale) => {
    const po = readFileSync(
      resolve(import.meta.dirname, `../../../../platform/i18n/locales/${locale}/messages.po`),
      "utf8",
    );
    for (const message of PILL_MESSAGES) {
      const label = catalogEntry(po, message);
      expect([...label].length, `${locale} ${message.id} → ${label}`).toBeLessThanOrEqual(
        MAX_PILL_LABEL_CHARS,
      );
    }
  });
});
