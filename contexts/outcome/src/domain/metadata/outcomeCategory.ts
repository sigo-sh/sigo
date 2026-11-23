import { parseOutcomePipeMetadata, type OutcomePipeMetadata } from "./outcomePipeMetadata";

/**
 * 浏览分类（CONTEXT.md §OutcomeCategory，ADR-0161）。固定五值；`other` 没有自己的 tab，
 * 只在 All 下成组。domain 只发布 key，显示文案由壳经 i18n 映射。
 */
export type OutcomeCategory = "crypto" | "economics" | "tradfi" | "sports" | "other";

/** All 下的分组顺序（官方 `series` 的 tab 顺序，`other` 恒在最后）。 */
export const OUTCOME_CATEGORY_ORDER: ReadonlyArray<OutcomeCategory> = [
  "crypto",
  "economics",
  "tradfi",
  "sports",
  "other",
];

/** 分类判定的协议输入；全部取 wire 原值，不吃人类化后的展示名做判据。 */
export interface OutcomeCategoryInput {
  /** wire `name`（如 `template:binaryPrice` / `Recurring` / 自由文本问题名）。 */
  readonly name: string;
  /** wire `description`（模板市场是 keyword pipe；其余可能带 `metadata=` 段）。 */
  readonly description: string;
  /** 展示标题；只喂官方的 `\b(cpi|fed)\b` 兜底（官方对渲染后的名字跑这条正则）。 */
  readonly title: string;
  /** `outcomeTemplates` 各模板 description 里 `metadata=category:` 的值（template id → category）。 */
  readonly templateCategories: ReadonlyMap<string, string>;
  /** `perpCategories`（HIP-3 perp coin → category）。 */
  readonly perpCategories: ReadonlyMap<string, string>;
}

const METADATA_MARKER = "metadata=";
const TEMPLATE_PREFIX = "template:";
/** 官方把这些 HIP-3 perp 类别归 Tradfi（大小写敏感，与官方一致）。 */
const TRADFI_PERP_CATEGORIES: ReadonlySet<string> = new Set([
  "stocks",
  "indices",
  "commodities",
  "fx",
  "preipo",
]);
const ECONOMICS_TITLE_PATTERN = /\b(?:cpi|fed)\b/i;

/** description 里 `metadata=` 之后的 pipe metadata；无该段 → 空。 */
export function parseOutcomeDescriptionMetadata(description: string): OutcomePipeMetadata {
  const markerIndex = description.indexOf(METADATA_MARKER);
  if (markerIndex === -1) return {};
  return parseOutcomePipeMetadata(description.slice(markerIndex + METADATA_MARKER.length));
}

function isRecurring(input: OutcomeCategoryInput): boolean {
  const metadata = parseOutcomePipeMetadata(input.description);
  return metadata["class"] !== undefined && metadata["underlying"] !== undefined;
}

/** 市场声明的大类：模板市场取模板 description 的 metadata，其余取自身 description 的 metadata。 */
function declaredCategory(input: OutcomeCategoryInput): string | undefined {
  if (input.name.startsWith(TEMPLATE_PREFIX)) {
    return input.templateCategories.get(input.name.slice(TEMPLATE_PREFIX.length));
  }
  return parseOutcomeDescriptionMetadata(input.description)["category"];
}

/** price 类：主 dex perp → Crypto；HIP-3 perp 按 `perpCategories` 分 Crypto / Tradfi，其余 Other。 */
function priceCategory(input: OutcomeCategoryInput): OutcomeCategory {
  const perp = parseOutcomePipeMetadata(input.description)["perp"];
  if (perp === undefined) return "other";
  if (!perp.includes(":")) return "crypto";
  const perpCategory = input.perpCategories.get(perp);
  if (perpCategory === "crypto") return "crypto";
  return perpCategory !== undefined && TRADFI_PERP_CATEGORIES.has(perpCategory)
    ? "tradfi"
    : "other";
}

/**
 * 判定浏览分类，逐条对齐官方客户端（`.scratch/outcomes-hl-parity/FINDINGS.md` §4、ADR-0161）：
 * price → 按 perp；economics / sports 直取；标题命中 `cpi|fed` → Economics；Recurring → Crypto；
 * 其余 Other。
 */
export function resolveOutcomeCategory(input: OutcomeCategoryInput): OutcomeCategory {
  const declared = declaredCategory(input);
  if (declared === "price") return priceCategory(input);
  if (declared === "economics") return "economics";
  if (declared === "sports") return "sports";
  if (ECONOMICS_TITLE_PATTERN.test(input.title)) return "economics";
  if (isRecurring(input)) return "crypto";
  return "other";
}
