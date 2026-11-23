// 线程回读索引的纯函数（SIGLA-2019，ADR-0242 §12；实测见 docs/spikes/bot-long-context/do-fts5.md，分支 research/bot-do-fts5）。
//
// - **分词**：CJK 逐字加空格后交给 FTS5 的 `unicode61`，查询走短语。trigram 对 2 字词（强平 / 爆仓 / 杠杆）与 `5x` 静默 0 行，
//   `Intl.Segmenter("zh")` 会把交易术语切碎，所以两样都不用。全角先 NFKC 归一（「５ｘ」= `5x`）。
// - **范围**：只收用户原话与助手正文（text part）。Routine 的输入消息、tool 输出、推理一律不收：旧价格 / 旧仓位不以结构化形态回来，
//   网页原文搜不到，回读结果也不会被再次索引。
// - **Run 标签**：coin / oid 只取 tool 入参与写回执（审批的意图 + 结果），不取读结果。

/** 逐字切分的字符集：汉字与日韩文字。其余（拉丁字母、数字、ticker）照 `unicode61` 的整词规则。 */
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/** 索引正文 / 查询词共用的切分：NFKC 归一，CJK 每个字两侧补空格。 */
export function segmentForRecall(text: string): string {
  return text.normalize("NFKC").replace(CJK_CHAR, " $& ");
}

/**
 * 一条消息在 FTS 里最多几段文档、每段多少字符。DO SQLite 单个字符串约 2 MB 上限（`SQLITE_TOOBIG`），300K 字符按 UTF-8 最坏 4 字节
 * 也在 1.2 MB 以内；16 段 ≈ 480 万字符，再长的尾部不进索引（贴整份日志一类，回读要的是理由不是日志）。FTS rowid = 映射 rid × 16 + 段号。
 */
export const RECALL_PART_CHARS = 300_000;
export const RECALL_MAX_PARTS = 16;

/** 索引正文 → FTS 文档段：先切分，再按空白处断成 ≤ `RECALL_PART_CHARS` 的段（不把一个词劈成两半）。 */
export function recallDocumentsOf(text: string): string[] {
  const segmented = segmentForRecall(text);
  const parts: string[] = [];
  let start = 0;
  while (start < segmented.length && parts.length < RECALL_MAX_PARTS) {
    let end = Math.min(start + RECALL_PART_CHARS, segmented.length);
    if (end < segmented.length) {
      const space = segmented.lastIndexOf(" ", end);
      if (space > start) end = space;
    }
    const part = segmented.slice(start, end);
    if (part.trim() !== "") parts.push(part);
    start = end;
  }
  return parts;
}

/** 模型给的 1–5 个关键词 → FTS5 查询串（OR 连接的短语，不暴露 FTS 语法）。全是分隔符的词跳过；一个都不剩 → null。 */
export function recallMatchQuery(keywords: readonly string[]): string | null {
  const phrases = keywords.flatMap((keyword) => {
    const tokens = segmentForRecall(keyword).match(/[\p{L}\p{N}\p{Co}]+/gu);
    return tokens === null ? [] : [`"${tokens.join(" ")}"`];
  });
  return phrases.length === 0 ? null : phrases.join(" OR ");
}

/** 进索引要看的那部分消息形状（UIMessage 的子集）。 */
export interface RecallSourceMessage {
  readonly role: string;
  readonly parts: readonly unknown[];
  readonly metadata?: unknown;
}

/**
 * 一条消息进索引的正文：用户原话 / 助手正文的 text part 拼接；Routine 输入（`metadata.source = "routine"`）、system、没有正文的
 * 消息 → null（不进 FTS，但映射表照记，对账不再重读它）。
 */
export function recallTextOf(message: RecallSourceMessage): string | null {
  if (message.role !== "user" && message.role !== "assistant") return null;
  if (message.role === "user" && isRoutineInput(message.metadata)) return null;
  const text = message.parts
    .flatMap((part) => (isTextPart(part) ? [part.text] : []))
    .join("\n")
    .trim();
  return text === "" ? null : text;
}

/** Run 级标签。`coins` 原样大小写（HL 的 `xyz:TSLA` / `@107` 也是合法 coin），查询时不区分大小写。 */
export interface RunLabels {
  readonly coins: readonly string[];
  readonly oids: readonly string[];
}

/** 助手消息里各 tool 调用的入参（不碰 output）。 */
export function toolInputsOf(message: RecallSourceMessage): unknown[] {
  return message.parts.flatMap((part) => {
    if (typeof part !== "object" || part === null) return [];
    const { type, input } = part as { type?: unknown; input?: unknown };
    if (typeof type !== "string") return [];
    return (type.startsWith("tool-") || type === "dynamic-tool") && input !== undefined
      ? [input]
      : [];
  });
}

/**
 * 从 tool 入参 / 写回执里收 coin 与 oid：递归找键 `coin` / `coins`（字符串）与 `oid` / `newOid`（正整数或数字串）。HL 的 oid
 * 是 u64，按十进制字符串存，不经 number 算术。
 */
export function runLabelsOf(values: readonly unknown[]): RunLabels {
  const coins = new Set<string>();
  const oids = new Set<string>();
  const visit = (value: unknown, depth: number): void => {
    if (depth > 8 || typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    for (const [key, field] of Object.entries(value)) {
      if (key === "coin") addCoin(coins, field);
      else if (key === "coins" && Array.isArray(field))
        for (const coin of field) addCoin(coins, coin);
      else if (key === "oid" || key === "newOid") addOid(oids, field);
      else visit(field, depth + 1);
    }
  };
  for (const value of values) visit(value, 0);
  return { coins: [...coins], oids: [...oids] };
}

function addCoin(into: Set<string>, value: unknown): void {
  if (typeof value !== "string") return;
  const coin = value.trim();
  if (coin !== "" && coin.length <= 64) into.add(coin);
}

function addOid(into: Set<string>, value: unknown): void {
  const text = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text === "string" && /^[1-9]\d{0,19}$/.test(text)) into.add(text);
}

function isRoutineInput(metadata: unknown): boolean {
  return (
    typeof metadata === "object" &&
    metadata !== null &&
    (metadata as { source?: unknown }).source === "routine"
  );
}

function isTextPart(part: unknown): part is { type: "text"; text: string } {
  return (
    typeof part === "object" &&
    part !== null &&
    (part as { type?: unknown }).type === "text" &&
    typeof (part as { text?: unknown }).text === "string"
  );
}
