/**
 * OutcomeSlug —— outcome side 在 `/trade/<slug>` 里的标识，与官方 `app.hyperliquid.xyz` 逐字一致
 * （ADR-0162，取代 ADR-0029 的自有格式）。
 *
 * 规则是**客户端行为观察**（官方前端 bundle 2026-10-04 移植 + mainnet 实测原样落地），HL 文档
 * 不覆盖：`.scratch/outcomes-hl-parity/FINDINGS.md` §1。
 *
 * ```
 * body = `${outcomeSlug}-${sideSlug}`
 *   named outcome（question 名下）→ `${questionSlug}-${body}`
 *   Recurring priceBinary（standalone）→ `${body}-${mon-dd-hhmm}`
 * slug = venue ? `${norm(venue)}:${norm(body)}` : norm(body)
 * ```
 */
import { normalizeOutcomeSlugSegment } from "@sigla/shared-kernel/server";

import { parseOutcomePipeMetadata } from "./outcomePipeMetadata";
import { outcomeTemplateId, renderOutcomeTemplate, type OutcomeTemplate } from "./outcomeTemplate";

const VENUE_SEPARATOR = ":";
const RECURRING_NAME = "Recurring";
const MONTH_SLUGS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
] as const;

/** 官方 `iO`：有 venue 时加 `<venue>:` 前缀，两段各自归一。 */
function composeSlug(venue: string | undefined, body: string): string {
  return venue
    ? `${normalizeOutcomeSlugSegment(venue)}${VENUE_SEPARATOR}${normalizeOutcomeSlugSegment(body)}`
    : normalizeOutcomeSlugSegment(body);
}

/** 官方 `ag`：Recurring `expiry`（`YYYYMMDD-HHMM`，UTC）直接切成 `oct-05-0600`（日补零）。 */
function recurringExpirySlug(expiry: string): string {
  const month = MONTH_SLUGS[Number.parseInt(expiry.slice(4, 6), 10) - 1] ?? "";
  return `${month}-${expiry.slice(6, 8)}-${expiry.slice(9, 13)}`;
}

type RecurringSlugSpec =
  | {
      readonly kind: "priceBinary";
      readonly underlying: string;
      readonly targetPrice: string;
      readonly expiry: string;
    }
  | {
      readonly kind: "priceBucket";
      readonly underlying: string;
      readonly expiry: string;
      readonly thresholds: readonly [string, string];
    }
  | { readonly kind: "dummy"; readonly name: string };

/** 官方 `hO`：Recurring description 收窄；字段不全 → undefined（官方不为它建 slug）。 */
function parseRecurringSlugSpec(description: string): RecurringSlugSpec | undefined {
  const fields = parseOutcomePipeMetadata(description);
  const { underlying, expiry, period } = fields;
  switch (fields["class"]) {
    case "priceBinary": {
      const targetPrice = fields["targetPrice"];
      if (!underlying || !expiry || !targetPrice || !period) return undefined;
      return { kind: "priceBinary", underlying, targetPrice, expiry };
    }
    case "priceBucket": {
      const thresholds = fields["priceThresholds"]?.split(",");
      if (!underlying || !expiry || !period || thresholds?.length !== 2) return undefined;
      const [lower, upper] = thresholds;
      if (!lower || !upper) return undefined;
      return { kind: "priceBucket", underlying, expiry, thresholds: [lower, upper] };
    }
    case "dummy": {
      const name = fields["name"];
      if (name === undefined || fields["description"] === undefined) return undefined;
      return { kind: "dummy", name };
    }
    default:
      return undefined;
  }
}

function recurringBucketQuestionSlug(spec: { underlying: string; expiry: string }): string {
  return `${spec.underlying} price range ${recurringExpirySlug(spec.expiry)}`;
}

export interface OutcomeQuestionSlugInput {
  /** wire 原始 `name` / `description`（不是展示名）。 */
  readonly name: string;
  readonly description: string;
  readonly namedOutcomeCount: number;
  /** 名下（fallback + named）任一 outcome 带 venue。 */
  readonly hasVenue: boolean;
}

export interface OutcomeQuestionSlug {
  /** 名下 named outcome slug 的 question 前缀（未归一）。 */
  readonly prefix: string;
  /** Recurring 区间 question：named outcome 按 description `index` 取的结果名（Below / to / Above）。 */
  readonly recurringBucketNames: ReadonlyArray<string> | undefined;
}

/**
 * question 的 slug 前缀（官方 `QO` / `nk`）：带 venue 的 question 模板按 slug 口径代入；Recurring
 * 区间（恰 3 个 named）用 `{underlying} price range {mon-dd-hhmm}`；其余用 wire 原名。
 */
export function resolveOutcomeQuestionSlug(
  input: OutcomeQuestionSlugInput,
  templates: ReadonlyMap<string, OutcomeTemplate>,
): OutcomeQuestionSlug {
  if (input.hasVenue) {
    const template = templates.get(outcomeTemplateId(input.name) ?? "");
    const rendering =
      template?.role.kind === "question"
        ? renderOutcomeTemplate(template, input.description, "slug")
        : undefined;
    if (rendering !== undefined) {
      return { prefix: rendering.name, recurringBucketNames: undefined };
    }
  }
  const recurring =
    input.name === RECURRING_NAME ? parseRecurringSlugSpec(input.description) : undefined;
  if (recurring?.kind === "priceBucket" && input.namedOutcomeCount === 3) {
    const [lower, upper] = recurring.thresholds;
    return {
      prefix: recurringBucketQuestionSlug(recurring),
      recurringBucketNames: [`Below ${lower}`, `${lower} to ${upper}`, `Above ${upper}`],
    };
  }
  return { prefix: input.name, recurringBucketNames: undefined };
}

export interface OutcomeSlugParent {
  readonly slug: OutcomeQuestionSlug;
  /** 父 question 的模板 id（questionOutcome 模板须与之匹配才按模板代入）。 */
  readonly templateId: string | undefined;
}

export interface OutcomeSideSlugInput {
  /** wire 原始 `name` / `description` / `sideSpecs[].name`。 */
  readonly name: string;
  readonly description: string;
  readonly sideNames: ReadonlyArray<string>;
  readonly venue: string | undefined;
  /** 作为某 question 的 **named** outcome 时的父级（fallback 不挂前缀，官方如此，FINDINGS §1.4）。 */
  readonly question: OutcomeSlugParent | undefined;
}

interface OutcomeSlugSpec {
  readonly slug: string;
  readonly sideSlugs: ReadonlyArray<string>;
  /** Recurring priceBinary 的 expiry：standalone 时作日期后缀。 */
  readonly recurringExpiry: string | undefined;
}

/** 官方 `XO` → plain → `wO`；Recurring 区间 named outcome 由 question 覆盖（`nk`）。 */
function resolveOutcomeSlugSpec(
  input: OutcomeSideSlugInput,
  templates: ReadonlyMap<string, OutcomeTemplate>,
): OutcomeSlugSpec | undefined {
  const bucketNames = input.question?.slug.recurringBucketNames;
  if (bucketNames !== undefined) {
    const index = parseOutcomePipeMetadata(input.description)["index"];
    const slug = index === undefined ? undefined : bucketNames[Number(index)];
    return slug === undefined
      ? undefined
      : { slug, sideSlugs: input.sideNames, recurringExpiry: undefined };
  }

  if (input.venue !== undefined) {
    const template = templates.get(outcomeTemplateId(input.name) ?? "");
    const role = template?.role;
    const eligible =
      role?.kind === "standaloneOutcome" ||
      (role?.kind === "questionOutcome" && role.parent === input.question?.templateId);
    const rendering =
      template !== undefined && eligible
        ? renderOutcomeTemplate(template, input.description, "slug")
        : undefined;
    if (rendering !== undefined) {
      return {
        slug: rendering.name,
        sideSlugs: rendering.sideNames ?? input.sideNames,
        recurringExpiry: undefined,
      };
    }
  }

  if (input.name !== RECURRING_NAME) {
    return { slug: input.name, sideSlugs: input.sideNames, recurringExpiry: undefined };
  }
  const recurring = parseRecurringSlugSpec(input.description);
  switch (recurring?.kind) {
    case undefined:
      return undefined;
    case "dummy":
      return { slug: recurring.name, sideSlugs: input.sideNames, recurringExpiry: undefined };
    case "priceBinary":
      return {
        slug: `${recurring.underlying} above ${recurring.targetPrice}`,
        sideSlugs: input.sideNames,
        recurringExpiry: recurring.expiry,
      };
    case "priceBucket":
      return {
        slug: recurringBucketQuestionSlug(recurring),
        sideSlugs: input.sideNames,
        recurringExpiry: undefined,
      };
  }
}

/**
 * 一个 outcome 两侧的 OutcomeSlug（下标 = binary side）。wire 不足以建 slug（Recurring 字段不全、
 * 侧名缺失）→ undefined，该 outcome 不可经 slug 进入（官方同样不建表）。
 */
export function resolveOutcomeSideSlugs(
  input: OutcomeSideSlugInput,
  templates: ReadonlyMap<string, OutcomeTemplate>,
): readonly [string, string] | undefined {
  const spec = resolveOutcomeSlugSpec(input, templates);
  const [side0, side1] = spec?.sideSlugs ?? [];
  if (spec === undefined || side0 === undefined || side1 === undefined) return undefined;
  const sideSlug = (side: string): string => {
    const body = `${spec.slug}-${side}`;
    if (input.question !== undefined) {
      return composeSlug(input.venue, `${input.question.slug.prefix}-${body}`);
    }
    return composeSlug(
      input.venue,
      spec.recurringExpiry === undefined
        ? body
        : `${body}-${recurringExpirySlug(spec.recurringExpiry)}`,
    );
  };
  return [sideSlug(side0), sideSlug(side1)];
}
