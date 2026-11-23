// 自动群模板（ADR-0280 §6，SIGLA-2298）：asset / outcome 各一份、有版本。群**引用**模板（只记 kind），读的时候取当前
// 版本 + 单群覆盖合成「有效模板」——模板改一次，所有没覆盖该项的自动群立即生效。
// 模板字段 = 频道名 + 群规 + ADR-0282 §2 的全部阈值与开关（冷静期 / 限速 / 慢速 / 重复 / 提及上限 / AutoMod /
// 自动待审 / 防突袭）+ 自动群的链接白名单与屏蔽词（SIGLA-2346 补齐）。只有频道名与默认频道慢速在落地时用一次
// （改模板不改已有群），其余全部按引用读。

import { DEFAULT_CHANNEL_NAME } from "../socialRules";
import { normalizeGroupBlockedTerms } from "./groupBlockedTerms";
import {
  GROUP_LINK_HOST_LIMIT,
  isPlatformBlockedLinkHost,
  normalizeGroupLinkHost,
} from "./groupLinks";
import {
  AUTO_GROUP_MODERATION,
  parseGroupModerationConfig,
  parseGroupModerationOverrides,
  validateGroupModerationOverrides,
  validateGroupModerationPatch,
  type GroupModerationConfig,
} from "./groupSendRules";

export const AUTO_GROUP_TEMPLATE_KINDS = ["asset", "outcome"] as const;
export type AutoGroupTemplateKind = (typeof AUTO_GROUP_TEMPLATE_KINDS)[number];

export interface AutoGroupTemplate {
  readonly kind: AutoGroupTemplateKind;
  readonly version: number;
  /** 默认频道名（受众全体成员、所有人可发言，ADR-0278 §6）。 */
  readonly defaultChannelName: string;
  /** staff 频道名（受众与发言权都是 moderator 及以上，供该群 moderator 与运营协作）。 */
  readonly staffChannelName: string;
  /** 群规文案：落地时作为默认频道的第一条系统消息显示（正文按引用现取，不写死进消息行）。 */
  readonly rules: string;
  /** 审核阈值与开关（ADR-0282 §2）：按引用读，只有 `defaultSlowModeSeconds` 是落地时一次性用的。 */
  readonly moderation: GroupModerationConfig;
  /** 自动群额外允许的链接域名（叠在平台白名单之上，ADR-0282 §2 R7）。 */
  readonly linkHosts: readonly string[];
  /** 自动群的屏蔽词（字面 + `*`，与群词表同一套语法，ADR-0282 §2 R10）。 */
  readonly blockedTerms: readonly string[];
}

/** 单群覆盖：显式给过的项冻结在本群，其余继续跟随模板（审核配置逐字段）。 */
export type AutoGroupTemplateOverrides = Partial<
  Pick<
    AutoGroupTemplate,
    "defaultChannelName" | "staffChannelName" | "rules" | "linkHosts" | "blockedTerms"
  >
> & {
  readonly moderation?: Partial<GroupModerationConfig>;
};

const CHANNEL_NAME_MAX = 40;
const RULES_MAX = 4000;

function channelName(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" && [...value].length <= CHANNEL_NAME_MAX
    ? value
    : null;
}

function rulesText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" && [...value].length <= RULES_MAX
    ? value
    : null;
}

/** 模板 / 覆盖里的链接域名：逐条规范化、去重、拒平台黑名单；坏值整份拒绝。 */
function linkHostList(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length > GROUP_LINK_HOST_LIMIT) return null;
  const hosts: string[] = [];
  for (const item of value) {
    const host = normalizeGroupLinkHost(item);
    if (host === null || isPlatformBlockedLinkHost(host)) return null;
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

function blockedTermList(value: unknown): readonly string[] | null {
  const result = normalizeGroupBlockedTerms(value);
  return result.ok ? result.terms : null;
}

/** 模板编辑的拒绝码（运营台保存时整份拒绝，不静默回退）。 */
export type AutoGroupTemplateError =
  | "INVALID_TEMPLATE"
  | "INVALID_CHANNEL_NAME"
  | "INVALID_RULES"
  | "INVALID_MODERATION"
  | "INVALID_LINK_HOSTS"
  | "INVALID_BLOCKED_TERMS";

/** 模板正文（运营台写入的形状）：审核配置与两张表可省略，保存时补成完整默认值。 */
export interface AutoGroupTemplateBody {
  readonly defaultChannelName: string;
  readonly staffChannelName: string;
  readonly rules: string;
  readonly moderation?: unknown;
  readonly linkHosts?: unknown;
  readonly blockedTerms?: unknown;
}

/** 模板正文（运营台保存）：整份合法才返回，坏值整份拒绝。`version` 由写入方填。 */
export function validateAutoGroupTemplateBody(
  kind: AutoGroupTemplateKind,
  raw: unknown,
):
  | { readonly ok: true; readonly template: AutoGroupTemplate }
  | { readonly ok: false; readonly error: AutoGroupTemplateError } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { ok: false, error: "INVALID_TEMPLATE" };
  const record = raw as Record<string, unknown>;
  const defaultChannelName = channelName(record["defaultChannelName"]);
  if (defaultChannelName === null) return { ok: false, error: "INVALID_CHANNEL_NAME" };
  const staffChannelName = channelName(record["staffChannelName"]);
  if (staffChannelName === null) return { ok: false, error: "INVALID_CHANNEL_NAME" };
  const rules = rulesText(record["rules"]);
  if (rules === null) return { ok: false, error: "INVALID_RULES" };
  const moderation = validateGroupModerationPatch(record["moderation"], AUTO_GROUP_MODERATION);
  if (!moderation.ok) return { ok: false, error: "INVALID_MODERATION" };
  const linkHosts = record["linkHosts"] === undefined ? [] : linkHostList(record["linkHosts"]);
  if (linkHosts === null) return { ok: false, error: "INVALID_LINK_HOSTS" };
  const blockedTerms =
    record["blockedTerms"] === undefined ? [] : blockedTermList(record["blockedTerms"]);
  if (blockedTerms === null) return { ok: false, error: "INVALID_BLOCKED_TERMS" };
  return {
    ok: true,
    template: {
      kind,
      version: 0,
      defaultChannelName,
      staffChannelName,
      rules,
      moderation: moderation.config,
      linkHosts,
      blockedTerms,
    },
  };
}

/** 去掉未覆盖项之后的单群覆盖（`null` = 全部清回模板）。坏值整份拒绝。 */
export function parseAutoGroupOverridesInput(
  raw: unknown,
):
  | { readonly ok: true; readonly overrides: AutoGroupTemplateOverrides }
  | { readonly ok: false; readonly error: AutoGroupTemplateError } {
  if (raw === null) return { ok: true, overrides: {} };
  if (typeof raw !== "object" || Array.isArray(raw))
    return { ok: false, error: "INVALID_TEMPLATE" };
  const record = raw as Record<string, unknown>;
  const defaultChannelName =
    record["defaultChannelName"] === undefined ? null : channelName(record["defaultChannelName"]);
  const staffChannelName =
    record["staffChannelName"] === undefined ? null : channelName(record["staffChannelName"]);
  const rules = record["rules"] === undefined ? null : rulesText(record["rules"]);
  if (record["defaultChannelName"] !== undefined && defaultChannelName === null)
    return { ok: false, error: "INVALID_CHANNEL_NAME" };
  if (record["staffChannelName"] !== undefined && staffChannelName === null)
    return { ok: false, error: "INVALID_CHANNEL_NAME" };
  if (record["rules"] !== undefined && rules === null) return { ok: false, error: "INVALID_RULES" };
  const linkHosts = record["linkHosts"] === undefined ? null : linkHostList(record["linkHosts"]);
  if (record["linkHosts"] !== undefined && linkHosts === null)
    return { ok: false, error: "INVALID_LINK_HOSTS" };
  const blockedTerms =
    record["blockedTerms"] === undefined ? null : blockedTermList(record["blockedTerms"]);
  if (record["blockedTerms"] !== undefined && blockedTerms === null)
    return { ok: false, error: "INVALID_BLOCKED_TERMS" };
  if (
    record["moderation"] !== undefined &&
    (typeof record["moderation"] !== "object" || record["moderation"] === null)
  )
    return { ok: false, error: "INVALID_MODERATION" };
  const moderation = validateGroupModerationOverrides(record["moderation"]);
  if (!moderation.ok) return { ok: false, error: "INVALID_MODERATION" };
  return {
    ok: true,
    overrides: {
      ...(defaultChannelName === null ? {} : { defaultChannelName }),
      ...(staffChannelName === null ? {} : { staffChannelName }),
      ...(rules === null ? {} : { rules }),
      ...(linkHosts === null ? {} : { linkHosts }),
      ...(blockedTerms === null ? {} : { blockedTerms }),
      ...(Object.keys(moderation.overrides).length === 0
        ? {}
        : { moderation: moderation.overrides }),
    },
  };
}

/** D1 里的模板正文（JSON）→ 模板；形状不对 = null（调用方退回内置 v1）。 */
export function parseAutoGroupTemplate(
  kind: AutoGroupTemplateKind,
  version: number,
  bodyJson: string,
): AutoGroupTemplate | null {
  let body: unknown;
  try {
    body = JSON.parse(bodyJson);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  const defaultChannelName = channelName(record["defaultChannelName"]);
  const staffChannelName = channelName(record["staffChannelName"]);
  const rules = rulesText(record["rules"]);
  if (defaultChannelName === null || staffChannelName === null || rules === null) return null;
  return {
    kind,
    version,
    defaultChannelName,
    staffChannelName,
    rules,
    // 旧模板行（SIGLA-2298 播种）没有审核字段 / 两张表：退回内置默认值，不因缺字段整份模板作废。
    moderation: parseGroupModerationConfig(record["moderation"], AUTO_GROUP_MODERATION),
    linkHosts: linkHostList(record["linkHosts"]) ?? [],
    blockedTerms: blockedTermList(record["blockedTerms"]) ?? [],
  };
}

/**
 * 单群覆盖的 JSON（群 DO 里存的）→ 覆盖项；不合法的项丢掉，不让一项坏值拖垮整群。
 * 审核配置只保留显式覆盖过的字段——部分覆盖不能被补成整份覆盖（SIGLA-2346 复核 SIGLA-2314）。
 */
export function parseAutoGroupOverrides(json: string | null): AutoGroupTemplateOverrides {
  if (json === null) return {};
  let body: unknown;
  try {
    body = JSON.parse(json);
  } catch {
    return {};
  }
  if (typeof body !== "object" || body === null) return {};
  const record = body as Record<string, unknown>;
  const defaultChannelName = channelName(record["defaultChannelName"]);
  const staffChannelName = channelName(record["staffChannelName"]);
  const rules = rulesText(record["rules"]);
  const linkHosts = record["linkHosts"] === undefined ? null : linkHostList(record["linkHosts"]);
  const blockedTerms =
    record["blockedTerms"] === undefined ? null : blockedTermList(record["blockedTerms"]);
  const moderation = parseGroupModerationOverrides(record["moderation"]);
  return {
    ...(defaultChannelName === null ? {} : { defaultChannelName }),
    ...(staffChannelName === null ? {} : { staffChannelName }),
    ...(rules === null ? {} : { rules }),
    ...(linkHosts === null ? {} : { linkHosts }),
    ...(blockedTerms === null ? {} : { blockedTerms }),
    ...(Object.keys(moderation).length === 0 ? {} : { moderation }),
  };
}

/** 有效模板 = 当前版本模板，被单群覆盖逐项盖掉（审核配置逐字段盖）。 */
export function effectiveAutoGroupTemplate(
  template: AutoGroupTemplate,
  overrides: AutoGroupTemplateOverrides,
): AutoGroupTemplate {
  return {
    ...template,
    ...overrides,
    moderation: { ...template.moderation, ...overrides.moderation },
  };
}

// ── 字段目录（运营台模板页与群详情 Overrides 页签逐字一致的分区与字段，SIGLA-2346）────────────────────────────

/** 模板的扁平取值（顶层字段 + 审核配置的每个键）。 */
export type AutoGroupTemplateValues = Pick<
  AutoGroupTemplate,
  "defaultChannelName" | "staffChannelName" | "rules" | "linkHosts" | "blockedTerms"
> &
  GroupModerationConfig;

type TopLevelKey =
  "defaultChannelName" | "staffChannelName" | "rules" | "linkHosts" | "blockedTerms";

const TOP_LEVEL_KEYS: readonly TopLevelKey[] = [
  "defaultChannelName",
  "staffChannelName",
  "rules",
  "linkHosts",
  "blockedTerms",
];

/** 字段的生效范围：按引用（已有群立即跟随）/ 只在落地时用一次。 */
export type AutoGroupFieldAppliesTo = "all_groups" | "new_groups";

export interface AutoGroupTemplateField {
  readonly id: string;
  readonly section: "channels" | "posting" | "links" | "automod" | "raid";
  /** 这个字段由哪些取值组成（组合字段如提及上限 = 普通 / 新成员两档）。 */
  readonly keys: readonly (keyof AutoGroupTemplateValues)[];
  readonly appliesTo: AutoGroupFieldAppliesTo;
}

/**
 * 运营台可编辑 / 可覆盖的模板字段（ADR-0280 §6 + ADR-0282 §2）。频道名与默认频道慢速只在落地时用，其余按引用。
 * 限速窗口（10 秒）不开放编辑。
 */
export const AUTO_GROUP_TEMPLATE_FIELDS: readonly AutoGroupTemplateField[] = [
  {
    id: "defaultChannelName",
    section: "channels",
    keys: ["defaultChannelName"],
    appliesTo: "new_groups",
  },
  {
    id: "staffChannelName",
    section: "channels",
    keys: ["staffChannelName"],
    appliesTo: "new_groups",
  },
  {
    id: "rules",
    section: "channels",
    keys: ["rules"],
    appliesTo: "all_groups",
  },
  {
    id: "joinCooldownSeconds",
    section: "posting",
    keys: ["joinCooldownSeconds"],
    appliesTo: "all_groups",
  },
  {
    id: "rateLimitMessages",
    section: "posting",
    keys: ["rateLimitMessages"],
    appliesTo: "all_groups",
  },
  {
    id: "newMemberRateLimitMessages",
    section: "posting",
    keys: ["newMemberRateLimitMessages"],
    appliesTo: "all_groups",
  },
  {
    id: "duplicateWindowSeconds",
    section: "posting",
    keys: ["duplicateWindowSeconds"],
    appliesTo: "all_groups",
  },
  {
    id: "defaultSlowModeSeconds",
    section: "posting",
    keys: ["defaultSlowModeSeconds"],
    appliesTo: "new_groups",
  },
  {
    id: "mentionLimit",
    section: "posting",
    keys: ["mentionLimit", "newMemberMentionLimit"],
    appliesTo: "all_groups",
  },
  {
    id: "linkHosts",
    section: "links",
    keys: ["linkHosts"],
    appliesTo: "all_groups",
  },
  {
    id: "blockedTerms",
    section: "links",
    keys: ["blockedTerms"],
    appliesTo: "all_groups",
  },
  {
    id: "autoModDenials",
    section: "automod",
    keys: ["autoModDenials", "autoModWindowSeconds"],
    appliesTo: "all_groups",
  },
  {
    id: "autoModMuteSeconds",
    section: "automod",
    keys: ["autoModMuteSeconds"],
    appliesTo: "all_groups",
  },
  {
    id: "autoHoldReports",
    section: "automod",
    keys: ["autoHoldReports"],
    appliesTo: "all_groups",
  },
  {
    id: "raidJoinPerMinute",
    section: "raid",
    keys: ["raidJoinPerMinute", "raidJoinMultiplier"],
    appliesTo: "all_groups",
  },
  {
    id: "raidDurationSeconds",
    section: "raid",
    keys: ["raidDurationSeconds"],
    appliesTo: "all_groups",
  },
];

export function autoGroupTemplateFieldOf(id: string): AutoGroupTemplateField | null {
  return AUTO_GROUP_TEMPLATE_FIELDS.find((field) => field.id === id) ?? null;
}

function isTopLevel(key: keyof AutoGroupTemplateValues): key is TopLevelKey {
  return (TOP_LEVEL_KEYS as readonly string[]).includes(key);
}

/** 覆盖了哪些字段（字段任一组成键被覆盖即算）；D1 投影与「N of 16 fields overridden」共用。 */
export function autoGroupOverriddenFieldIds(overrides: AutoGroupTemplateOverrides): string[] {
  return AUTO_GROUP_TEMPLATE_FIELDS.filter((field) =>
    field.keys.some((key) =>
      isTopLevel(key) ? overrides[key] !== undefined : overrides.moderation?.[key] !== undefined,
    ),
  ).map((field) => field.id);
}

/** 字段在某份模板 / 覆盖里的取值切片（`{ key: value }`）；覆盖里没有 = null。 */
export function autoGroupFieldSliceOf(
  field: AutoGroupTemplateField,
  source: AutoGroupTemplate | AutoGroupTemplateOverrides,
): Readonly<Record<string, unknown>> | null {
  const slice: Record<string, unknown> = {};
  for (const key of field.keys) {
    const value = isTopLevel(key)
      ? (source as Partial<AutoGroupTemplate>)[key]
      : source.moderation?.[key];
    if (value !== undefined) slice[key] = value;
  }
  return Object.keys(slice).length === 0 ? null : slice;
}

/**
 * 单群覆盖改一个字段（运营台 Overrides 页签，SIGLA-2346）：`value = null` 清回模板；
 * 否则 `value` 是该字段全部组成键的取值切片（`{ mentionLimit: 3, newMemberMentionLimit: 1 }`），缺键或坏值整次拒绝。
 */
export function setAutoGroupOverrideField(
  current: AutoGroupTemplateOverrides,
  fieldId: string,
  value: unknown,
):
  | { readonly ok: true; readonly overrides: AutoGroupTemplateOverrides }
  | {
      readonly ok: false;
      readonly error: AutoGroupTemplateError | "UNKNOWN_FIELD";
    } {
  const field = autoGroupTemplateFieldOf(fieldId);
  if (field === null) return { ok: false, error: "UNKNOWN_FIELD" };
  const top: Record<string, unknown> = { ...current };
  const moderation: Record<string, unknown> = { ...current.moderation };
  delete top["moderation"];
  for (const key of field.keys) {
    if (isTopLevel(key)) delete top[key];
    else delete moderation[key];
  }
  if (value !== null) {
    if (typeof value !== "object" || Array.isArray(value))
      return { ok: false, error: "INVALID_TEMPLATE" };
    const record = value as Record<string, unknown>;
    for (const key of field.keys) {
      if (record[key] === undefined) return { ok: false, error: "INVALID_MODERATION" };
      if (isTopLevel(key)) top[key] = record[key];
      else moderation[key] = record[key];
    }
  }
  return parseAutoGroupOverridesInput({
    ...top,
    ...(Object.keys(moderation).length === 0 ? {} : { moderation }),
  });
}

/**
 * 内置 v1（与 SOCIAL_DB 迁移 0008 播种的两行逐字一致）：D1 读不到模板时的兜底，保证落地不因模板表故障失败。
 */
export const BUILT_IN_AUTO_GROUP_TEMPLATES: Readonly<
  Record<AutoGroupTemplateKind, AutoGroupTemplate>
> = {
  asset: {
    kind: "asset",
    version: 1,
    defaultChannelName: DEFAULT_CHANNEL_NAME,
    staffChannelName: "staff",
    moderation: AUTO_GROUP_MODERATION,
    linkHosts: [],
    blockedTerms: [],
    rules:
      "Welcome! This group is hosted by Sigla for everyone trading this asset.\n" +
      "• Be respectful. No spam, shilling or pump calls.\n" +
      "• Never share seed phrases or private keys. Sigla staff and group moderators will never DM you asking for funds or keys.\n" +
      "• Nothing here is financial advice.",
  },
  outcome: {
    kind: "outcome",
    version: 1,
    defaultChannelName: DEFAULT_CHANNEL_NAME,
    staffChannelName: "staff",
    moderation: AUTO_GROUP_MODERATION,
    linkHosts: [],
    blockedTerms: [],
    rules:
      "Welcome! This group is hosted by Sigla for everyone following this outcome.\n" +
      "• Be respectful. No spam or vote-buying.\n" +
      "• Never share seed phrases or private keys. Sigla staff and group moderators will never DM you asking for funds or keys.\n" +
      "• Nothing here is financial advice.",
  },
};
