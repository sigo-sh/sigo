// 惰性内容检查（ADR-0292 §6，SIGLA-2395）：污染 Run 里自有写的内容要「惰性」才可能自动执行——
// (i) 不含会被对方服务或客户端自动加载的外部资源（外链图片、embed、iframe、CSS url() …）；
// (ii) 内容里每个 URL 都在本 Run 的污染来源内容或所有者消息里原样出现过（模型拼出来的 URL 是典型外泄手法：把私有数据塞进查询串）。
// 纯函数；按哪些字段算「写入内容」由各 connector 防腐层按清单 schema 给出。同一套 URL 抽取也给发出卡的「来路不明的链接」警示用（§5）。
// 本检查只针对 URL 这一种外泄载体做「原样出现」比对，不是一般化的数据流追踪（ADR-0292 Considered Options）。

/** 本 Run 上下文里可作为「原样出现过」依据的文本：所有者消息（含 Routine 的 task）与 tool 结果（含污染来源内容）。 */
export interface ContentProvenance {
  readonly ownerTexts: readonly string[];
  readonly toolTexts: readonly string[];
}

export const EMPTY_PROVENANCE: ContentProvenance = { ownerTexts: [], toolTexts: [] };

export type InertVerdict =
  | { readonly inert: true }
  | {
      readonly inert: false;
      /** 会被自动加载的资源片段（标签名 / `url(` / markdown 图片）。 */
      readonly autoloadResources: readonly string[];
      /** 没在上下文里原样出现过的 URL。 */
      readonly unverifiedUrls: readonly string[];
    };

// 带 scheme 的 URL（含 `data:` / `javascript:` 这类不带 `//` 的）、`www.` 开头的裸主机（客户端会自动成链），以及带路径 / 查询串 /
// 片段的裸域名 `<label>.<tld>/…`（SIGLA-2380 review 第 8 条：`evil.example/?d=<私有数据>` 不带 scheme 也会被多数客户端自动成链，
// 照样是外泄载体）。不带路径的裸域名不算（`example.com` 这类提及太常见，且查询串才是塞数据的地方）。
const URL_PATTERN =
  /\b(?:[a-z][a-z0-9+.-]{1,31}:\/\/[^\s<>"'`]+|(?:data|javascript|vbscript):[^\s<>"'`]+|www\.[^\s<>"'`]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}[/?#][^\s<>"'`]*)/gi;
// 结尾的标点多半是句子的，不是 URL 的。
const TRAILING_PUNCTUATION = /[.,;:!?)\]}'"]+$/;

/** 文本里的 URL（去掉结尾标点、按首次出现去重）。 */
export function extractUrls(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(TRAILING_PUNCTUATION, "");
    if (url !== "") found.add(url);
  }
  return [...found];
}

// 会被渲染端自动拉取的资源：HTML 嵌入类标签、带 src / srcset / background / poster 属性的任何标签、CSS url()、markdown 图片。
const AUTOLOAD_PATTERNS: readonly RegExp[] = [
  /<\s*(?:img|image|iframe|frame|embed|object|video|audio|source|track|link|script|svg|style|meta|base|bgsound|picture|input)\b/gi,
  /\b(?:src|srcset|background|poster|lowsrc|dynsrc|xlink:href)\s*=/gi,
  /\burl\s*\(/gi,
  /!\[[^\]]*\]\s*\(/g,
];

/** 会被自动加载的资源片段（空 = 没有）。 */
export function autoloadResources(text: string): string[] {
  const found = new Set<string>();
  for (const pattern of AUTOLOAD_PATTERNS) {
    for (const match of text.matchAll(pattern))
      found.add(match[0].toLowerCase().replace(/\s+/g, ""));
  }
  return [...found];
}

/** 这个 URL 在上下文里原样出现过（区分大小写、整串子串比对）。 */
export function urlAppearsIn(url: string, provenance: ContentProvenance): boolean {
  return (
    provenance.ownerTexts.some((text) => text.includes(url)) ||
    provenance.toolTexts.some((text) => text.includes(url))
  );
}

/** 写入内容（各字段的文本）是否惰性。 */
export function inertContent(
  fields: readonly string[],
  provenance: ContentProvenance,
): InertVerdict {
  const autoload = [...new Set(fields.flatMap(autoloadResources))];
  const unverified = [
    ...new Set(fields.flatMap(extractUrls).filter((url) => !urlAppearsIn(url, provenance))),
  ];
  return autoload.length === 0 && unverified.length === 0
    ? { inert: true }
    : { inert: false, autoloadResources: autoload, unverifiedUrls: unverified };
}

/**
 * 发出卡的「新收件人」（ADR-0292 §5）：既不是所有者本人的账号、也没在所有者亲口发的消息里出现过的收件地址（大小写不敏感）。
 * 只提示、不拦。
 */
export function newRecipients(
  recipients: readonly string[],
  ownAccounts: readonly string[],
  provenance: ContentProvenance,
): string[] {
  const own = new Set(ownAccounts.map((account) => account.toLowerCase()));
  const ownerText = provenance.ownerTexts.join("\n").toLowerCase();
  return recipients.filter((recipient) => {
    const address = recipient.toLowerCase();
    return !own.has(address) && !ownerText.includes(address);
  });
}

/** 一段任意 JSON（tool 结果）里的全部字符串值，按出现顺序。给 {@link ContentProvenance.toolTexts} 用。 */
export function stringsIn(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, into);
  else if (typeof value === "object" && value !== null)
    for (const item of Object.values(value)) stringsIn(item, into);
  return into;
}
