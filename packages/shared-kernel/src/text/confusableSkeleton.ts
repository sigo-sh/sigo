// 同形字骨架（ADR-0282 §2 R10 / §7）：NFKC + 小写 + 去零宽 + 常见同形字 / 数字形似折叠。
// 屏蔽词（social）与保护词（users）共用同一张折叠表——两处各写一份，迟早一条命中另一条不命中。
//
// `foldDigits: false` 只折叠字母 / 符号同形字，数字留作分隔符：保护词判定要用两种骨架各判一次——
// 折叠后 `Sig1a` / `0fficial` 命中；不折叠时 `official2026` 的尾缀数字才能被当成「词 + 数字」。

/** 常见同形字 / 数字形似折叠（ADR-0282 §2 R10 / §7 同一张表）。 */
export const CONFUSABLE_HOMOGLYPHS: Readonly<Record<string, string>> = {
  // Cyrillic
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  у: "y",
  х: "x",
  і: "i",
  ѕ: "s",
  ԁ: "d",
  һ: "h",
  ӏ: "l",
  // Greek
  α: "a",
  ε: "e",
  ι: "i",
  κ: "k",
  ν: "v",
  ο: "o",
  ρ: "p",
  τ: "t",
  υ: "u",
  χ: "x",
  ѵ: "v",
  // 数字 / 符号形似
  "0": "o",
  "1": "l",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "8": "b",
  "9": "g",
  $: "s",
  "@": "a",
};

const DIGIT_KEYS = /^[0-9]$/u;

function homoglyphPattern(foldDigits: boolean): RegExp {
  const keys = Object.keys(CONFUSABLE_HOMOGLYPHS).filter(
    (char) => foldDigits || !DIGIT_KEYS.test(char),
  );
  return new RegExp(`[${keys.map((char) => char.replace(/[-\\\]^]/g, "\\$&")).join("")}]`, "gu");
}

const HOMOGLYPH_PATTERN = homoglyphPattern(true);
const LETTER_HOMOGLYPH_PATTERN = homoglyphPattern(false);

export interface ConfusableSkeletonOptions {
  /**
   * 是否折叠数字形似（默认 true，与 ADR-0282 §2 R10 的屏蔽词骨架一致）。
   * false = 数字留作原样（保护词判定用第二种骨架，见文件头注释）。
   */
  readonly foldDigits?: boolean;
}

/** NFKC + 小写 + 去零宽 + 同形字折叠后的文本骨架（ADR-0282 §2 R10 / §7 共用）。 */
export function confusableSkeleton(text: string, options: ConfusableSkeletonOptions = {}): string {
  const foldDigits = options.foldDigits ?? true;
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/gu, "")
    .replace(
      foldDigits ? HOMOGLYPH_PATTERN : LETTER_HOMOGLYPH_PATTERN,
      (char) => CONFUSABLE_HOMOGLYPHS[char] ?? char,
    );
}
