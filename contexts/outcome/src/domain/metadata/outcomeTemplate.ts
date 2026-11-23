import { parseOutcomePipeMetadata } from "./outcomePipeMetadata";
import { formatOutcomeTimestamp, formatOutcomeTimestampSlugUtc } from "./outcomeTimestamp";

/** `outcomeTemplates` keyword 的渲染 hint（wire 原值，如 `dateTime` / `uDecimal` / `hlPerp`）。 */
export interface OutcomeTemplateKeyword {
  readonly name: string;
  readonly hint: string;
}

/**
 * 模板 `role`（wire 原值收窄）：question 模板、standalone 模板（带两侧名模板）、某 question 模板
 * 名下的 named outcome 模板（`parent` = 父模板 id），其余形状归 `unrecognized`。
 */
export type OutcomeTemplateRole =
  | { readonly kind: "question" }
  | { readonly kind: "standaloneOutcome"; readonly sideNames: readonly [string, string] }
  | { readonly kind: "questionOutcome"; readonly parent: string }
  /** wire 出现未识别的 role：模板仍用于展示标题，但不参与 slug 的模板代入（官方同样跳过）。 */
  | { readonly kind: "unrecognized" };

/**
 * `outcomeTemplates` 的一条模板（wire 经 ACL 收窄后的只读形状）。
 * 市场 wire `name = template:<id>`，`description` 是该模板 keyword 的 pipe 取值。
 */
export interface OutcomeTemplate {
  readonly id: string;
  /** 标题模板，含 `{keyword}` 占位（如 `{perp} above {threshold} at {time}?`）。 */
  readonly name: string;
  readonly keywords: ReadonlyArray<OutcomeTemplateKeyword>;
  /** 模板角色；standalone 模板的两侧名模板在 `role.sideNames`。 */
  readonly role: OutcomeTemplateRole;
  /** 模板 description 里 `metadata=category:` 的值。 */
  readonly category: string | undefined;
  /**
   * 模板 wire `description` 原文（渲染前，含 `{keyword}` 占位）。SIGLA-1356 搜索 metadata 取值要在
   * 代入市场自身 keyword 之后才能定位 `metadata=` 段（如 `awardEntryWins` 的 `subCategory:{field}`）。
   */
  readonly description: string;
}

export interface OutcomeTemplateRendering {
  readonly name: string;
  readonly sideNames: readonly [string, string] | undefined;
}

const TEMPLATE_PREFIX = "template:";
const UTC_SUFFIX = " UTC";
const WIRE_TIMESTAMP = /^\d{8}-\d{4}$/;

/** wire `name` 为 `template:<id>` 时取模板 id。 */
export function outcomeTemplateId(wireName: string): string | undefined {
  return wireName.startsWith(TEMPLATE_PREFIX) ? wireName.slice(TEMPLATE_PREFIX.length) : undefined;
}

export function humanizeOutcomeTemplateName(templateName: string, fallback: string): string {
  const readable = templateName
    .replace(/[{}]/g, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/(\D)(\d+)/g, "$1 $2")
    .trim();
  if (readable === "") return fallback;
  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 结尾的 `at ` / `At ` 改成 `on ` / `On `（官方：时刻点前用 on，`by` 不动）。 */
function atToOn(text: string): string {
  const match = /(?:^|[^A-Za-z])(A|a)t $/.exec(text);
  if (match === null) return text;
  return `${text.slice(0, -3)}${match[1] === "A" ? "On" : "on"} `;
}

/** dateTime keyword 预处理：删掉紧随其后的字面 ` UTC`（标题按本地时区渲染），`at {k}` → `on {k}`。 */
function normalizeDateTimeKeyword(template: string, keyword: string): string {
  const placeholder = `{${keyword}}`;
  const pieces = template.split(`${placeholder}${UTC_SUFFIX}`).join(placeholder).split(placeholder);
  return pieces
    .map((piece, index) => (index === pieces.length - 1 ? piece : atToOn(piece)))
    .join(placeholder);
}

/**
 * 代入口径：`display` = 卡片标题（千分位、本地时区，SIGLA-975）；`slug` = OutcomeSlug 原料
 * （UTC + 字面 ` UTC`，数字不分组——官方按 viewer locale 分组再被归一删掉，fr-FR 会漏成 `-`，
 * Sigla 固定成纯数字，FINDINGS §1.2 / §1.4）。
 */
export type OutcomeTemplateRenderMode = "display" | "slug";

function renderKeywordValue(value: string, hint: string, mode: OutcomeTemplateRenderMode): string {
  switch (hint) {
    case "dateTime": {
      if (!WIRE_TIMESTAMP.test(value)) return value;
      if (mode === "slug") {
        const utc = formatOutcomeTimestampSlugUtc(value);
        return utc === undefined ? value : `${utc}${UTC_SUFFIX}`;
      }
      return formatOutcomeTimestamp(value) ?? value;
    }
    case "uDecimal": {
      if (mode === "slug") return value;
      const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
      if (match?.[1] === undefined) return value;
      const integer = groupThousands(match[1]);
      return match[2] === undefined ? integer : `${integer}.${match[2]}`;
    }
    case "uInt":
      if (mode === "slug") return value;
      return /^\d+$/.test(value) ? groupThousands(value) : value;
    default:
      return value;
  }
}

/** 任一 keyword 缺值 → undefined，由调用方兜底。 */
function resolveTemplateKeywordValues(
  template: OutcomeTemplate,
  description: string,
  mode: OutcomeTemplateRenderMode,
): ReadonlyArray<readonly [string, string]> | undefined {
  const fields = parseOutcomePipeMetadata(description);
  const values: Array<readonly [string, string]> = [];
  for (const keyword of template.keywords) {
    const value = fields[keyword.name];
    if (value === undefined) return undefined;
    values.push([keyword.name, renderKeywordValue(value, keyword.hint, mode)]);
  }
  return values;
}

function substituteTemplateKeywords(
  text: string,
  template: OutcomeTemplate,
  values: ReadonlyArray<readonly [string, string]>,
): string {
  const normalized = template.keywords
    .filter((keyword) => keyword.hint === "dateTime")
    .reduce((acc, keyword) => normalizeDateTimeKeyword(acc, keyword.name), text);
  return values.reduce((acc, [name, value]) => acc.split(`{${name}}`).join(value), normalized);
}

/**
 * 按官方客户端算法把模板代入市场自身的 keyword 取值（客户端行为观察，
 * `.scratch/outcomes-hl-parity/FINDINGS.md` §1.2；SIGLA-975）：`hlPerp` 原样（保留 `xyz:` 等
 * dex 前缀），其余 hint 按 `mode` 渲染。任一 keyword 缺值 → undefined，由调用方兜底。
 */
export function renderOutcomeTemplate(
  template: OutcomeTemplate,
  description: string,
  mode: OutcomeTemplateRenderMode = "display",
): OutcomeTemplateRendering | undefined {
  const values = resolveTemplateKeywordValues(template, description, mode);
  if (values === undefined) return undefined;
  const role = template.role;
  return {
    name: substituteTemplateKeywords(template.name, template, values),
    sideNames:
      role.kind === "standaloneOutcome"
        ? [
            substituteTemplateKeywords(role.sideNames[0], template, values),
            substituteTemplateKeywords(role.sideNames[1], template, values),
          ]
        : undefined,
  };
}

/**
 * 模板市场图标标的（SIGLA-1357，官方 `JO({fields,keywords})` 移植）：模板 keyword 里恰好一个
 * `hint === "hlPerp"` 时，取该 keyword 在市场自身 description 的取值；0 个或 >1 个 → undefined
 * （无法唯一判定标的）。值原样返回（含 `xyz:` 等 HIP-3 dex 前缀），`k` 倍数前缀的归一化由调用方做。
 */
export function templateIconUnderlying(
  template: OutcomeTemplate,
  description: string,
): string | undefined {
  const hlPerpKeywords = template.keywords.filter((keyword) => keyword.hint === "hlPerp");
  const [only] = hlPerpKeywords;
  if (only === undefined || hlPerpKeywords.length !== 1) return undefined;
  const value = parseOutcomePipeMetadata(description)[only.name];
  return value === undefined || value.trim() === "" ? undefined : value;
}

/**
 * 模板 wire `description` 原文渲染后的结果（`{keyword}` 代入市场自身取值，display 口径）；
 * 任一 keyword 缺值 → undefined。供搜索 metadata 取值定位渲染后的 `metadata=` 段用（SIGLA-1356）。
 */
export function renderOutcomeTemplateDescription(
  template: OutcomeTemplate,
  description: string,
): string | undefined {
  const values = resolveTemplateKeywordValues(template, description, "display");
  if (values === undefined) return undefined;
  return substituteTemplateKeywords(template.description, template, values);
}

/**
 * 模板市场的展示名：能渲染就逐字对齐官方卡片（SIGLA-975）；模板缺失（`outcomeTemplates` 读失败）
 * 或 keyword 缺值时退回人类化的模板 id，不把 `template:` 交给下游。
 */
export function presentOutcomeTemplate(
  templateId: string,
  description: string,
  templates: ReadonlyMap<string, OutcomeTemplate>,
  fallback: string,
): OutcomeTemplateRendering {
  const template = templates.get(templateId);
  const rendering =
    template === undefined ? undefined : renderOutcomeTemplate(template, description);
  return (
    rendering ?? { name: humanizeOutcomeTemplateName(templateId, fallback), sideNames: undefined }
  );
}
