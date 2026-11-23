import type { SkillCatalogEntry } from "./skillCatalog";

// `read_skill` 的 `query`（ADR-0307 §4.2）：对本 bot 可见、可被模型调用的 skill 做 BM25，只索引 name + 目录描述，回 top-5 的 name + 描述，
// 不回正文。目录折叠（§4.1）省略的 skill 靠它找到。纯函数：每次现建索引（≤ 100 条，单次微秒级），不持久化。

/** 至多回几条。 */
export const SKILL_SEARCH_LIMIT = 5;

// Okapi BM25 的常用缺省参数
const K1 = 1.2;
const B = 0.75;

const WORD = /[\p{Script=Latin}\p{N}]+/gu;
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;

/**
 * 词元：拉丁字母 / 数字按词（小写、NFKC；name 的连字符自然切开）；中日韩没有空格分词，按单字 + 相邻二字切（召回靠单字、排序靠二字）。
 */
export function skillSearchTokens(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const tokens: string[] = [...(normalized.match(WORD) ?? [])];
  for (const run of normalized.match(CJK_RUN) ?? []) {
    const chars = [...run];
    tokens.push(...chars);
    for (let index = 0; index + 1 < chars.length; index += 1) {
      tokens.push(`${chars[index]!}${chars[index + 1]!}`);
    }
  }
  return tokens;
}

/** BM25 打分，只回得分 > 0 的前 {@link SKILL_SEARCH_LIMIT} 条；同分按 name 码点序（确定性）。 */
export function searchSkillCatalog(
  entries: readonly SkillCatalogEntry[],
  query: string,
): SkillCatalogEntry[] {
  const terms = [...new Set(skillSearchTokens(query))];
  if (terms.length === 0 || entries.length === 0) return [];
  const docs = entries.map((entry) => {
    const tokens = skillSearchTokens(`${entry.name} ${entry.description}`);
    const counts = new Map<string, number>();
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    return { entry, length: tokens.length, counts };
  });
  const averageLength = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1;
  const idf = new Map(
    terms.map((term) => {
      const containing = docs.filter((doc) => doc.counts.has(term)).length;
      return [term, Math.log(1 + (docs.length - containing + 0.5) / (containing + 0.5))];
    }),
  );
  return docs
    .map((doc) => ({
      entry: doc.entry,
      score: terms.reduce((sum, term) => {
        const frequency = doc.counts.get(term) ?? 0;
        if (frequency === 0) return sum;
        const norm = K1 * (1 - B + (B * doc.length) / averageLength);
        return sum + (idf.get(term) ?? 0) * ((frequency * (K1 + 1)) / (frequency + norm));
      }, 0),
    }))
    .filter((hit) => hit.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.entry.name < b.entry.name ? -1 : a.entry.name > b.entry.name ? 1 : 0),
    )
    .slice(0, SKILL_SEARCH_LIMIT)
    .map((hit) => hit.entry);
}
