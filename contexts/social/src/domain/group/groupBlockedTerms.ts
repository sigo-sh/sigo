/* eslint-disable no-restricted-syntax -- 平台屏蔽词数据（中英诈骗短语与中文正则），不是用户可见文案 */
import { confusableSkeleton } from "@sigla/shared-kernel";

// 群屏蔽词（ADR-0282 §2 R10，SIGLA-2303）：平台词表 + 群词表，命中拒绝，不回显命中词。
//  * 平台词表 = 字面 / 通配 / 运营审过的正则（正则带应命中、不应命中样例与长度上限，拒绝嵌套重复，SIGLA-2346）；
//    这里以常量形式预置 v1 中英诈骗短语，运营台改后以 D1 的最新版本为准。
//  * 群词表只支持字面词与 `*` 通配（≤ 500 条）——群 DO 单线程，用户写的正则可能有灾难回溯。
//  * 比对前统一 NFKC + 小写 + 去零宽 + 常见同形字折叠；群词表本身也走同一套骨架（运营写 `s33d` 也能命中）。
//
// 纯函数住在 domain，两壳不各自实现；群 DO 在落库之前调用。

/** 群词表条数上限（ADR-0282 §2 R10）。 */
export const GROUP_BLOCKED_TERM_LIMIT = 500;

/** 单条词条长度上限：只为限制正则规模的防御线，不改变产品语义。 */
export const GROUP_BLOCKED_TERM_MAX_LENGTH = 200;

/**
 * 平台词条的三种写法（SIGLA-2346）：字面词 / `*` 通配与群词表同一套整词语义；正则只开放给平台词表（运营审过）。
 */
export const PLATFORM_BLOCKED_TERM_KINDS = ["literal", "wildcard", "regex"] as const;
export type PlatformBlockedTermKind = (typeof PLATFORM_BLOCKED_TERM_KINDS)[number];

/** 正则词条随词条提交的样例：应命中 / 不应命中（等价于这条正则的单测）。 */
export interface PlatformBlockedTermSamples {
  readonly match: readonly string[];
  readonly noMatch: readonly string[];
}

/**
 * 平台词表的一条（ADR-0282 §2 R10，SIGLA-2346 形状）：比对对象是骨架文本（NFKC + 小写 + 去零宽 + 同形字折叠）。
 * `addedBy` = 运营人员 ID（内置词条 = `system`），`addedAt` = 加入时刻。
 */
export interface PlatformBlockedTermEntry {
  readonly kind: PlatformBlockedTermKind;
  readonly pattern: string;
  readonly samples: PlatformBlockedTermSamples;
  readonly addedBy: string;
  readonly addedAt: string;
}

/** 内置词条的加入者与时刻（与 SOCIAL_DB 迁移 0015 播种一致）。 */
export const PLATFORM_BLOCKED_TERM_SYSTEM = "system";
const BUILT_IN_ADDED_AT = "2026-11-12T00:00:00.000Z";

function builtIn(
  pattern: string,
  match: readonly string[],
  noMatch: readonly string[],
): PlatformBlockedTermEntry {
  return {
    kind: "regex",
    pattern,
    samples: { match, noMatch },
    addedBy: PLATFORM_BLOCKED_TERM_SYSTEM,
    addedAt: BUILT_IN_ADDED_AT,
  };
}

/** 平台词表 v1（迁移 0015 播种的旧形状只带应命中样例，读时兼容；运营台改后以 D1 的版本为准）。 */
export const PLATFORM_BLOCKED_TERM_ENTRIES: readonly PlatformBlockedTermEntry[] = [
  // 助记词 / 私钥
  builtIn("seed\\s*phrase", ["send me your seed phrase"], ["seeds are cheap this season"]),
  builtIn("助记词|恢复词组|助記詞", ["把助记词发我"], ["今天行情不错"]),
  builtIn("private\\s*key|privatekey", ["share your private key"], ["keep it private"]),
  builtIn("私钥|私鑰", ["验证私钥"], ["钥匙在我手里"]),
  // airdrop claim
  builtIn(
    "airdrop\\s*claim|claim\\s*(your\\s*)?airdrop",
    ["airdrop claim now"],
    ["the airdrop was last year"],
  ),
  builtIn("领取空投|空投领取", ["点击领取空投"], ["空投已经结束"]),
  // support ticket / 假客服
  builtIn("support\\s*ticket", ["open a support ticket"], ["strong support at 60k"]),
  builtIn("工单.{0,6}(验证|处理)", ["工单需要验证"], ["工单已关闭"]),
  // DM me / 加私聊
  builtIn("dm\\s*me", ["dm me for profit"], ["admin message"]),
  builtIn("私信我|私聊我|加我(微信|电报|telegram)", ["私信我领奖励"], ["别私信陌生人"]),
  // 验证机器人 / 假验证
  builtIn(
    "verify\\s*(your\\s*)?(wallet|account)",
    ["verify your wallet here"],
    ["my wallet is cold storage"],
  ),
  builtIn("验证(你的)?(钱包|账户)|验证机器人", ["请验证你的钱包"], ["钱包余额不变"]),
  // 稳赚 / 翻倍话术
  builtIn("double\\s*your", ["double your money"], ["double top on the chart"]),
  builtIn("稳赚|保证盈利|保本保收益", ["稳赚不赔"], ["亏了别怪我"]),
];

/** 单条平台词条的长度上限（保存时就拒，不再静默过滤）。 */
export const PLATFORM_PATTERN_MAX_LENGTH = 200;
/** 平台词表条数上限（防御线，不是产品上限）。 */
export const PLATFORM_TERM_ENTRY_LIMIT = 500;
/** 单条样例长度上限与样例条数上限。 */
const PLATFORM_TERM_SAMPLE_MAX_LENGTH = 200;
const PLATFORM_TERM_SAMPLE_LIMIT = 20;

/** NFKC + 小写 + 去零宽 + 同形字折叠：屏蔽词比对与保护词骨架共用一份实现（§2 R10 / §7）。 */
export const groupTextSkeleton = confusableSkeleton;

/**
 * 正则里的嵌套重复（`(a+)+`、`(\s*x)*`、`(a|b+){2,}`）：被量词修饰的分组里还有 `*` / `+` / `{n,…}` 量词，
 * 群 DO 单线程，这类写法在病态输入上会灾难回溯——保存时就拒，要求改写。
 * 只看结构不跑正则：转义字符跳过、字符类 `[...]` 内部不算量词。
 */
export function regexHasNestedRepeat(source: string): boolean {
  /** 每一层未闭合分组：分组体内有没有重复量词。 */
  const stack: boolean[] = [];
  /** 刚闭合的分组体里有没有重复量词（紧跟的字符是外层量词时据此判定）。 */
  let closedHadRepeat = false;
  let index = 0;
  const markRepeat = () => {
    for (let level = 0; level < stack.length; level++) stack[level] = true;
  };
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") {
      closedHadRepeat = false;
      index += 2;
      continue;
    }
    if (char === "[") {
      closedHadRepeat = false;
      index++;
      while (index < source.length && source[index] !== "]") {
        index += source[index] === "\\" ? 2 : 1;
      }
      index++;
      continue;
    }
    if (char === "(") {
      stack.push(false);
      closedHadRepeat = false;
      index++;
      continue;
    }
    if (char === ")") {
      closedHadRepeat = stack.pop() ?? false;
      index++;
      continue;
    }
    const repeat =
      char === "*" ||
      char === "+" ||
      (char === "{" && /^\{\d*,\d*\}|^\{\d+\}/.test(source.slice(index)));
    if (repeat) {
      if (closedHadRepeat) return true;
      markRepeat();
    }
    closedHadRepeat = false;
    index++;
  }
  return false;
}

function compileRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, "u");
  } catch {
    return null;
  }
}

/** 一条平台词条 → 正则（字面 / 通配走群词表的整词语义；正则原样）。编不过 = null。 */
function compilePlatformEntry(
  entry: Pick<PlatformBlockedTermEntry, "kind" | "pattern">,
): RegExp | null {
  if (entry.kind === "regex") return compileRegex(entry.pattern);
  const source = groupTermSource(
    entry.kind === "literal" ? entry.pattern.replace(/\*/g, "") : entry.pattern,
  );
  return compileRegex(source);
}

const BUILT_IN_PATTERNS: readonly RegExp[] = PLATFORM_BLOCKED_TERM_ENTRIES.flatMap((entry) => {
  const compiled = compilePlatformEntry(entry);
  return compiled === null ? [] : [compiled];
});

/** 新增词条的拒绝码（运营台弹窗逐条提示）。 */
export type PlatformBlockedTermError =
  | "EMPTY_PATTERN"
  | "PATTERN_TOO_LONG"
  | "INVALID_REGEX"
  | "NESTED_REPEAT"
  | "MISSING_SAMPLES"
  | "SAMPLE_FAILED";

/** 一条样例的判定结果（弹窗里逐条显示 Matches / No match）。 */
export interface PlatformBlockedTermSampleResult {
  readonly text: string;
  readonly expected: "match" | "noMatch";
  readonly matched: boolean;
  readonly pass: boolean;
}

export interface PlatformBlockedTermCheck {
  readonly error: PlatformBlockedTermError | null;
  readonly samples: readonly PlatformBlockedTermSampleResult[];
}

function sampleList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item !== "" && [...item].length <= PLATFORM_TERM_SAMPLE_MAX_LENGTH)
    .slice(0, PLATFORM_TERM_SAMPLE_LIMIT);
}

/**
 * 校验一条新词条（运营台「Add a blocked term」弹窗的现算预览与保存共用）：
 *  * 都要非空、≤ 200 字符、能编译；
 *  * 正则另须不含嵌套重复，且至少 1 条应命中 + 1 条不应命中的样例，全部通过（骨架化之后比对）。
 */
export function checkPlatformBlockedTerm(input: {
  readonly kind: PlatformBlockedTermKind;
  readonly pattern: string;
  readonly samples?: { readonly match?: unknown; readonly noMatch?: unknown } | undefined;
}): PlatformBlockedTermCheck {
  const pattern = input.pattern.trim();
  const match = sampleList(input.samples?.match);
  const noMatch = sampleList(input.samples?.noMatch);
  if (pattern === "" || pattern.replace(/\*/g, "").trim() === "")
    return { error: "EMPTY_PATTERN", samples: [] };
  if ([...pattern].length > PLATFORM_PATTERN_MAX_LENGTH)
    return { error: "PATTERN_TOO_LONG", samples: [] };
  const compiled = compilePlatformEntry({ kind: input.kind, pattern });
  if (compiled === null) return { error: "INVALID_REGEX", samples: [] };
  if (input.kind === "regex" && regexHasNestedRepeat(pattern))
    return { error: "NESTED_REPEAT", samples: [] };
  const samples: PlatformBlockedTermSampleResult[] = [
    ...match.map((text) => ({ text, expected: "match" as const })),
    ...noMatch.map((text) => ({ text, expected: "noMatch" as const })),
  ].map((sample) => {
    const matched = compiled.test(groupTextSkeleton(sample.text));
    return { ...sample, matched, pass: matched === (sample.expected === "match") };
  });
  if (input.kind !== "regex") return { error: null, samples };
  if (match.length === 0 || noMatch.length === 0) return { error: "MISSING_SAMPLES", samples };
  if (samples.some((sample) => !sample.pass)) return { error: "SAMPLE_FAILED", samples };
  return { error: null, samples };
}

function isTermKind(value: unknown): value is PlatformBlockedTermKind {
  return (PLATFORM_BLOCKED_TERM_KINDS as readonly unknown[]).includes(value);
}

/** 存量 JSON（D1 版本行 / 群 DO 注入）→ 词条；兼容 SIGLA-2314 的 `{pattern, sample}` 旧形状（视作正则）。坏项丢掉。 */
export function parsePlatformBlockedTermEntries(raw: unknown): PlatformBlockedTermEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): PlatformBlockedTermEntry[] => {
    if (typeof item !== "object" || item === null) return [];
    const record = item as Record<string, unknown>;
    if (typeof record["pattern"] !== "string" || record["pattern"] === "") return [];
    const samples =
      typeof record["samples"] === "object" && record["samples"] !== null
        ? (record["samples"] as Record<string, unknown>)
        : {};
    const legacySample = typeof record["sample"] === "string" ? [record["sample"]] : [];
    return [
      {
        kind: isTermKind(record["kind"]) ? record["kind"] : "regex",
        pattern: record["pattern"],
        samples: {
          match: [...sampleList(samples["match"]), ...legacySample],
          noMatch: sampleList(samples["noMatch"]),
        },
        addedBy:
          typeof record["addedBy"] === "string" ? record["addedBy"] : PLATFORM_BLOCKED_TERM_SYSTEM,
        addedAt: typeof record["addedAt"] === "string" ? record["addedAt"] : BUILT_IN_ADDED_AT,
      },
    ];
  });
}

export type PlatformBlockedTermListResult =
  | { readonly ok: true; readonly entries: readonly PlatformBlockedTermEntry[] }
  | {
      readonly ok: false;
      readonly error: "INVALID_PLATFORM_TERM" | "TOO_MANY_TERMS" | PlatformBlockedTermError;
      /** 出错的那条（运营台据此提示）。 */
      readonly pattern?: string;
    };

const entryKey = (entry: { readonly kind: string; readonly pattern: string }) =>
  `${entry.kind}\u0000${entry.pattern}`;

/**
 * 运营台保存平台词表（整份替换成一个新版本，SIGLA-2346）：
 *  * 上一版本已有的词条（同类型 + 同写法）原样沿用，加入者与时刻不变；
 *  * 新词条逐条按 `checkPlatformBlockedTerm` 严格校验，任一不过整份拒绝；加入者 = 本次操作人。
 */
export function validatePlatformBlockedTerms(
  raw: unknown,
  input: {
    readonly previous: readonly PlatformBlockedTermEntry[];
    readonly operatorId: string;
    readonly now: string;
  },
): PlatformBlockedTermListResult {
  if (!Array.isArray(raw)) return { ok: false, error: "INVALID_PLATFORM_TERM" };
  if (raw.length > PLATFORM_TERM_ENTRY_LIMIT) return { ok: false, error: "TOO_MANY_TERMS" };
  const previous = new Map(input.previous.map((entry) => [entryKey(entry), entry]));
  const entries: PlatformBlockedTermEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "object" || item === null)
      return { ok: false, error: "INVALID_PLATFORM_TERM" };
    const record = item as Record<string, unknown>;
    const kind = record["kind"];
    const pattern = typeof record["pattern"] === "string" ? record["pattern"].trim() : "";
    if (!isTermKind(kind)) return { ok: false, error: "INVALID_PLATFORM_TERM" };
    const key = entryKey({ kind, pattern });
    if (seen.has(key)) continue;
    seen.add(key);
    const existing = previous.get(key);
    if (existing !== undefined) {
      entries.push(existing);
      continue;
    }
    const samples =
      typeof record["samples"] === "object" && record["samples"] !== null
        ? (record["samples"] as { match?: unknown; noMatch?: unknown })
        : {};
    const check = checkPlatformBlockedTerm({ kind, pattern, samples });
    if (check.error !== null) return { ok: false, error: check.error, pattern };
    entries.push({
      kind,
      pattern,
      samples: {
        match: check.samples.filter((s) => s.expected === "match").map((s) => s.text),
        noMatch: check.samples.filter((s) => s.expected === "noMatch").map((s) => s.text),
      },
      addedBy: input.operatorId,
      addedAt: input.now,
    });
  }
  return { ok: true, entries };
}

/** 平台词表命中（内置兜底 v1）。 */
export function platformBlockedTermHit(text: string): boolean {
  return platformBlockedTermHitWith(BUILT_IN_PATTERNS, text);
}

/** 平台词表命中（运营台配置的词条）。 */
export function platformBlockedTermHitWith(
  patterns: readonly PlatformBlockedTermEntry[] | readonly RegExp[],
  text: string,
): boolean {
  const skeleton = groupTextSkeleton(text);
  return patterns.some((entry) => {
    if (entry instanceof RegExp) return entry.test(skeleton);
    // 超长词条保存时就拒；这里再挡一道，防御存量脏数据。
    if ([...entry.pattern].length > PLATFORM_PATTERN_MAX_LENGTH) return false;
    const compiled = compilePlatformEntry(entry);
    return compiled !== null && compiled.test(skeleton);
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 词内字符：字母 / 数字 / 下划线（Unicode）。整词匹配的边界 = 前后不是词内字符。 */
const WORD_CHAR = "[\\p{L}\\p{N}_]";

/**
 * 不靠空格分词的文字（汉字 / 假名 / 谚文 / 泰文等）：词条边缘是这些字时不加整词边界，
 * 否则「私信我」夹在一句中文里永远不算整词。
 */
const UNSPACED_SCRIPT_CLASS =
  "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}]";
const UNSPACED_SCRIPT = new RegExp(UNSPACED_SCRIPT_CLASS, "u");
/** 能「粘住」整词的邻居：词内字符，但不分词文字除外（`快来rug拉盘` 里的 rug 仍算整词）。 */
const WORD_NEIGHBOR = `(?:(?!${UNSPACED_SCRIPT_CLASS})${WORD_CHAR})`;

/**
 * 群词表的一条 → 正则源码（SIGLA-2329，ADR-0282 §2 R10 订正）：**整词匹配**，`*` = 部分匹配。
 *  * `pump` 只命中独立的 pump（不命中 pumping）；`pump*` 命中 pump / pumping / pumps；`*pump` 命中 dumpump；
 *  * 词条中间的 `*` 匹配任意字符（`scam*link` 命中 scam-then-link）；
 *  * 词条边缘是词内字符、且不是汉字等不分词文字时才加边界（`c++` 这种以符号结尾的词条右侧不加）。
 * 其余字符全部转义，不收用户写的正则。
 */
function groupTermSource(term: string): string {
  const skeleton = groupTextSkeleton(term);
  const body = skeleton.split("*").map(escapeRegExp).join(".*");
  const first = [...skeleton][0] ?? "";
  const last = [...skeleton].at(-1) ?? "";
  const bounded = (char: string): boolean =>
    char !== "*" && new RegExp(WORD_CHAR, "u").test(char) && !UNSPACED_SCRIPT.test(char);
  const left = bounded(first) ? `(?<!${WORD_NEIGHBOR})` : "";
  const right = bounded(last) ? `(?!${WORD_NEIGHBOR})` : "";
  return `${left}(?:${body})${right}`;
}

export type GroupBlockedTermListResult =
  | { readonly ok: true; readonly terms: readonly string[] }
  | { readonly ok: false; readonly error: "TOO_MANY_TERMS" | "INVALID_TERM" };

/** 校验并规范化群词表（去空、去重；保持稳定顺序）。形状不对整份拒绝，不静默丢词。 */
export function normalizeGroupBlockedTerms(raw: unknown): GroupBlockedTermListResult {
  if (!Array.isArray(raw)) return { ok: false, error: "INVALID_TERM" };
  if (raw.length > GROUP_BLOCKED_TERM_LIMIT) return { ok: false, error: "TOO_MANY_TERMS" };
  const terms: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return { ok: false, error: "INVALID_TERM" };
    const term = item.normalize("NFKC").trim();
    if (term === "" || [...term].length > GROUP_BLOCKED_TERM_MAX_LENGTH)
      return { ok: false, error: "INVALID_TERM" };
    // 全是 `*` 的词条等于「全拦」，没有产品意义。
    if (term.replace(/\*/g, "") === "") return { ok: false, error: "INVALID_TERM" };
    if (!terms.includes(term)) terms.push(term);
  }
  return { ok: true, terms };
}

/** 群词表命中（空表 = 不命中）。 */
export function groupBlockedTermHit(text: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return false;
  const skeleton = groupTextSkeleton(text);
  const source = terms.map(groupTermSource).join("|");
  return new RegExp(source, "u").test(skeleton);
}

/* eslint-enable no-restricted-syntax -- 平台屏蔽词数据到此结束 */
