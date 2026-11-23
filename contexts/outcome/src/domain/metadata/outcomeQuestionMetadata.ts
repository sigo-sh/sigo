import type { OutcomeIconIdentity } from "../entities/OutcomeQuestion";
import { parseOutcomeDescriptionMetadata, type OutcomeCategory } from "./outcomeCategory";
import { parseOutcomePipeMetadata } from "./outcomePipeMetadata";
import {
  outcomeTemplateId,
  presentOutcomeTemplate,
  templateIconUnderlying,
  type OutcomeTemplate,
} from "./outcomeTemplate";
import { formatOutcomeTimestamp } from "./outcomeTimestamp";

export interface OutcomeQuestionPresentation {
  readonly name: string;
  readonly subCategory: string | undefined;
  /**
   * 标的自带的图标身份（recurring underlying，或模板市场恰好一个 `hlPerp` keyword 的取值）；
   * 分类图标由 {@link outcomeCategoryIcon} 按分类补。
   */
  readonly icon: OutcomeIconIdentity | undefined;
  readonly slotNameOverrides: ReadonlyArray<string>;
}

interface RecurringSpec {
  readonly className: string | undefined;
  readonly underlying: string | undefined;
  readonly expiry: string | undefined;
  readonly priceThresholds: ReadonlyArray<string>;
  readonly targetPrice: string | undefined;
}

function normalizeSubCategory(value: string | undefined): string | undefined {
  if (value === undefined || value === "N/A" || value.trim() === "") return undefined;
  return value;
}

/**
 * 图标标的符号归一（SIGLA-1357，官方 `z8` 移植）：HL 的 `k` 倍数前缀（如 `kPEPE`）展示图标用原生
 * 符号，去掉开头的 `k`；`km:` 前缀（如 HIP-3 某 dex 的记号）不是该前缀，原样保留；其余 dex 前缀
 * （`xyz:AAPL` 等）本就不以 `k` 开头，原样保留。
 */
function normalizeOutcomeIconSymbol(underlying: string): string {
  if (underlying.startsWith("km:") || underlying.length <= 1) return underlying;
  return underlying.startsWith("k") ? underlying.slice(1) : underlying;
}

function parseRecurringSpec(description: string): RecurringSpec | undefined {
  const metadata = parseOutcomePipeMetadata(description);
  if (metadata["class"] === undefined || metadata["underlying"] === undefined) return undefined;

  return {
    className: metadata["class"],
    underlying: metadata["underlying"],
    expiry: metadata["expiry"],
    priceThresholds: metadata["priceThresholds"]?.split(",").filter(Boolean) ?? [],
    targetPrice: metadata["targetPrice"],
  };
}

/** 复用 recurring metadata 解析；普通模板的 perp/time 不算 recurring。 */
export function outcomeRecurringContract(
  description: string,
): { readonly underlying: string } | undefined {
  const spec = parseRecurringSpec(description);
  if (spec?.className !== "priceBinary" && spec?.className !== "priceBucket") return undefined;
  const underlying = spec?.underlying;
  if (underlying === undefined || underlying.trim() === "") return undefined;
  return { underlying };
}

function recurringQuestionName(spec: RecurringSpec): string | undefined {
  if (spec.underlying === undefined) return undefined;
  const expiry = formatOutcomeTimestamp(spec.expiry);

  if (spec.className === "priceBucket") {
    return expiry === undefined
      ? `${spec.underlying} price range?`
      : `${spec.underlying} price range on ${expiry}?`;
  }

  const threshold = spec.targetPrice ?? spec.priceThresholds[0];
  if (threshold !== undefined) {
    return expiry === undefined
      ? `${spec.underlying} above ${threshold}?`
      : `${spec.underlying} above ${threshold} on ${expiry}?`;
  }

  return undefined;
}

/** sports 分类的默认图白名单（官方 `rA` 移植）：只有这两个子类有现成的 `<subCategory>_outcome.svg`。 */
const SPORTS_ICON_SUBCATEGORIES: ReadonlySet<string> = new Set(["basketball", "football"]);

/**
 * 分类图标身份（SIGLA-1357）：economics 恒给默认图（不看 subCategory，官方 `economics_outcome.svg`
 * 覆盖整个分类）；sports 只认白名单子类，其余子类无分类图标——壳按 `hash` 兜底着色，不再瞎拼
 * 不存在的 `<subCategory>_outcome.svg`。
 */
export function outcomeCategoryIcon(
  category: OutcomeCategory,
  subCategory: string | undefined,
): OutcomeIconIdentity | undefined {
  if (category === "economics")
    return { kind: "category", category: "economics", subCategory: undefined };
  const normalizedSubCategory = subCategory?.toLowerCase();
  if (
    category === "sports" &&
    normalizedSubCategory !== undefined &&
    SPORTS_ICON_SUBCATEGORIES.has(normalizedSubCategory)
  ) {
    return { kind: "category", category: "sports", subCategory: normalizedSubCategory };
  }
  return undefined;
}

/** `{keyword}` 占位整串匹配（如 `{sport}`），非占位的静态值（如 `N/A`）不命中。 */
const SUBCATEGORY_PLACEHOLDER = /^\{(.+)\}$/;

/**
 * 模板市场的 subCategory（SIGLA-1357）：模板**自身**（未渲染）description 的 `subCategory:` 段
 * 若是静态值（`N/A` 等）直接用；若是单个 `{keyword}` 占位，只取该一个 keyword 在市场自身
 * description 的取值——不要求模板其余 keyword 都齐（它们与 subCategory 无关，官方 `metadata=`
 * 段位于模板 description 尾部，市场侧缺某个无关字段不该连 subCategory 一起丢，
 * `sportsContestWinner` 的真实 wire 夹具就只给了 `sport` 而非全部 keyword）。
 */
function templateSubCategory(template: OutcomeTemplate, description: string): string | undefined {
  const rawSubCategory = parseOutcomeDescriptionMetadata(template.description)["subCategory"];
  if (rawSubCategory === undefined) return undefined;
  const placeholder = SUBCATEGORY_PLACEHOLDER.exec(rawSubCategory);
  if (placeholder === null) return normalizeSubCategory(rawSubCategory);
  const keywordName = placeholder[1];
  return normalizeSubCategory(
    keywordName === undefined ? undefined : parseOutcomePipeMetadata(description)[keywordName],
  );
}

function recurringSlotNames(spec: RecurringSpec): ReadonlyArray<string> {
  if (spec.className !== "priceBucket") return [];
  const [lower, upper] = spec.priceThresholds;
  if (lower === undefined || upper === undefined) return [];
  return [`Below ${lower}`, `${lower} to ${upper}`, `Above ${upper}`];
}

export function resolveOutcomeQuestionPresentation(
  name: string,
  description: string,
  templates: ReadonlyMap<string, OutcomeTemplate>,
): OutcomeQuestionPresentation {
  const recurring = parseRecurringSpec(description);
  if (recurring !== undefined) {
    return {
      name: recurringQuestionName(recurring) ?? name,
      subCategory: undefined,
      icon:
        recurring.underlying === undefined
          ? undefined
          : { kind: "crypto", symbol: normalizeOutcomeIconSymbol(recurring.underlying) },
      slotNameOverrides: recurringSlotNames(recurring),
    };
  }

  const templateId = outcomeTemplateId(name);
  if (templateId !== undefined) {
    const template = templates.get(templateId);
    const underlying =
      template === undefined ? undefined : templateIconUnderlying(template, description);
    return {
      name: presentOutcomeTemplate(templateId, description, templates, "Outcome question").name,
      subCategory: template === undefined ? undefined : templateSubCategory(template, description),
      icon:
        underlying === undefined
          ? undefined
          : { kind: "crypto", symbol: normalizeOutcomeIconSymbol(underlying) },
      slotNameOverrides: [],
    };
  }

  return {
    name,
    subCategory: normalizeSubCategory(parseOutcomeDescriptionMetadata(description)["subCategory"]),
    icon: undefined,
    slotNameOverrides: [],
  };
}
