/**
 * 模板字段目录（照 `web-ops-templates` 与 `web-ops-group` Overrides 页签，两处分区与字段名逐字一致，SIGLA-2346）。
 * 字段 ID 与服务端 `AUTO_GROUP_TEMPLATE_FIELDS` 一致；这里只管显示（标签 / 格式化 / 编辑框的短写法与解析），
 * 取值范围是给编辑框的即时提示，最终以服务端保存校验为准。
 */
import type {
  OpsAutoGroupTemplateWire,
  OpsModerationWire,
  OpsTemplateOverridesWire,
} from "./opsApi";

type TopKey = "defaultChannelName" | "staffChannelName" | "rules" | "linkHosts" | "blockedTerms";
export type TemplateValueKey = TopKey | keyof OpsModerationWire;

/** 一个字段的取值切片（`{ key: value }`），与服务端覆盖接口的 `value` 同形。 */
export type FieldSlice = Record<string, unknown>;

export type AppliesTo = "all_groups" | "new_groups";

export interface TemplateFieldDef {
  readonly id: string;
  readonly label: string;
  readonly keys: readonly TemplateValueKey[];
  readonly appliesTo: AppliesTo;
  /** 编辑框旁的单位 / 范围提示。 */
  readonly hint: string;
  /** 多行文本（群规）。 */
  readonly multiline?: boolean;
  /** 只读显示。 */
  readonly format: (slice: FieldSlice) => string;
  /** 编辑框里的短写法。 */
  readonly editText: (slice: FieldSlice) => string;
  /** 编辑框 → 切片；不合法给出原因。 */
  readonly parse: (text: string) => { slice: FieldSlice } | { error: string };
}

export interface TemplateSection {
  readonly label: string;
  readonly fields: readonly TemplateFieldDef[];
}

const TOP_KEYS: readonly string[] = [
  "defaultChannelName",
  "staffChannelName",
  "rules",
  "linkHosts",
  "blockedTerms",
];

export const APPLIES_LABEL: Record<AppliesTo, string> = {
  all_groups: "All groups now",
  new_groups: "New groups only",
};

/** Applies to 的胶囊色：按引用 = 成功色，只在落地时用 = 中性。 */
export const APPLIES_PILL: Record<AppliesTo, string> = {
  all_groups: "bg-success/14 text-success",
  new_groups: "bg-fill-2 text-muted-foreground",
};

// ── 格式化 ────────────────────────────────────────────────────────────────────────────────────────

const UNITS: readonly (readonly [number, string, string])[] = [
  [86_400, "day", "days"],
  [3_600, "h", "h"],
  [60, "min", "min"],
];

/** 秒 → `10 min` / `60 s` / `6 h` / `7 days`（整除的最大单位）。 */
export function formatSeconds(seconds: number): string {
  if (seconds === 0) return "0 s";
  for (const [size, one, many] of UNITS)
    if (seconds % size === 0) {
      const count = seconds / size;
      return `${String(count)} ${count === 1 ? one : many}`;
    }
  return `${String(seconds)} s`;
}

const DURATION = /^(\d+)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?)?$/i;

/** `15 min` / `30 s` / `1 h` / `2 days` / `90`（秒）→ 秒。 */
export function parseSeconds(text: string): number | null {
  const match = DURATION.exec(text.trim());
  if (match === null) return null;
  const value = Number.parseInt(match[1] ?? "", 10);
  const unit = (match[2] ?? "s").toLowerCase();
  if (unit.startsWith("d")) return value * 86_400;
  if (unit.startsWith("h")) return value * 3_600;
  if (unit === "m" || unit.startsWith("min")) return value * 60;
  return value;
}

function numbersOf(text: string): number[] {
  return [...text.matchAll(/\d+/g)].map((match) => Number.parseInt(match[0], 10));
}

function listOf(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((item) => item.trim().replace(/^[“"]|[”"]$/g, ""))
    .filter((item) => item !== "");
}

function quoteList(items: readonly string[]): string {
  return items.map((item) => `“${item}”`).join(", ");
}

function rulesSummary(rules: string): string {
  const lines = rules.split("\n").filter((line) => line.trim() !== "");
  const first = lines[0] ?? "";
  return `${String(lines.length)} line${lines.length === 1 ? "" : "s"} · “${first}”`;
}

const num = (slice: FieldSlice, key: string): number => {
  const value = slice[key];
  return typeof value === "number" ? value : 0;
};
const str = (slice: FieldSlice, key: string): string => {
  const value = slice[key];
  return typeof value === "string" ? value : "";
};
const arr = (slice: FieldSlice, key: string): string[] => {
  const value = slice[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
};

function inRange(value: number | null, min: number, max: number): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= min && value <= max;
}

// ── 字段构造 ────────────────────────────────────────────────────────────────────────────────────

function channelField(
  id: "defaultChannelName" | "staffChannelName",
  label: string,
): TemplateFieldDef {
  return {
    id,
    label,
    keys: [id],
    appliesTo: "new_groups",
    hint: "name",
    format: (slice) => `#${str(slice, id)}`,
    editText: (slice) => str(slice, id),
    parse: (text) => {
      const name = text.trim().replace(/^#/, "");
      return name === "" || [...name].length > 40
        ? { error: "Use 1 to 40 characters." }
        : { slice: { [id]: name } };
    },
  };
}

function durationField(
  id: keyof OpsModerationWire,
  label: string,
  range: readonly [number, number],
  hint: string,
): TemplateFieldDef {
  return {
    id,
    label,
    keys: [id],
    appliesTo: "all_groups",
    hint,
    format: (slice) => formatSeconds(num(slice, id)),
    editText: (slice) => formatSeconds(num(slice, id)),
    parse: (text) => {
      const seconds = parseSeconds(text);
      return inRange(seconds, range[0], range[1])
        ? { slice: { [id]: seconds } }
        : {
            error: `Must be between ${formatSeconds(range[0])} and ${formatSeconds(range[1])}.`,
          };
    },
  };
}

function countField(
  id: keyof OpsModerationWire,
  label: string,
  range: readonly [number, number],
  suffix: (count: number) => string = (count) => String(count),
  hint = `${String(range[0])} to ${String(range[1])}`,
): TemplateFieldDef {
  return {
    id,
    label,
    keys: [id],
    appliesTo: "all_groups",
    hint,
    format: (slice) => suffix(num(slice, id)),
    editText: (slice) => String(num(slice, id)),
    parse: (text) => {
      const value = /^\d+$/.test(text.trim()) ? Number.parseInt(text.trim(), 10) : null;
      return inRange(value, range[0], range[1])
        ? { slice: { [id]: value } }
        : {
            error: `Must be between ${String(range[0])} and ${String(range[1])}.`,
          };
    },
  };
}

/** 慢速模式档位（ADR-0282 §2 R4）。 */
const SLOW_MODE_TIERS = [0, 5, 10, 30, 60, 300, 900, 3_600, 21_600];

const DAY = 86_400;

export const TEMPLATE_SECTIONS: readonly TemplateSection[] = [
  {
    label: "Channels and rules",
    fields: [
      channelField("defaultChannelName", "Default channel name"),
      channelField("staffChannelName", "Staff channel name"),
      {
        id: "rules",
        label: "Group rules",
        keys: ["rules"],
        appliesTo: "all_groups",
        hint: "text",
        multiline: true,
        format: (slice) => rulesSummary(str(slice, "rules")),
        editText: (slice) => str(slice, "rules"),
        parse: (text) =>
          text.trim() === "" || [...text].length > 4_000
            ? { error: "Use 1 to 4,000 characters." }
            : { slice: { rules: text } },
      },
    ],
  },
  {
    label: "Posting",
    fields: [
      durationField("joinCooldownSeconds", "Join cooldown", [0, 7 * DAY], "0 s to 7 days"),
      countField("rateLimitMessages", "Messages per 10 s", [1, 100]),
      countField("newMemberRateLimitMessages", "New members, messages per 10 s", [1, 100]),
      durationField("duplicateWindowSeconds", "Duplicate message window", [0, 3_600], "0 s to 1 h"),
      {
        id: "defaultSlowModeSeconds",
        label: "Slow mode, default channel",
        keys: ["defaultSlowModeSeconds"],
        appliesTo: "new_groups",
        hint: "0, 5 s, 10 s, 30 s, 1 m, 5 m, 15 m, 1 h, 6 h",
        format: (slice) => {
          const seconds = num(slice, "defaultSlowModeSeconds");
          return seconds === 0 ? "Off" : formatSeconds(seconds);
        },
        editText: (slice) => formatSeconds(num(slice, "defaultSlowModeSeconds")),
        parse: (text) => {
          const seconds = text.trim().toLowerCase() === "off" ? 0 : parseSeconds(text);
          return seconds !== null && SLOW_MODE_TIERS.includes(seconds)
            ? { slice: { defaultSlowModeSeconds: seconds } }
            : { error: "Pick 0, 5 s, 10 s, 30 s, 1 m, 5 m, 15 m, 1 h or 6 h." };
        },
      },
      {
        id: "mentionLimit",
        label: "Mentions per message",
        keys: ["mentionLimit", "newMemberMentionLimit"],
        appliesTo: "all_groups",
        hint: "Members · new members, 1 to 20",
        format: (slice) =>
          `${String(num(slice, "mentionLimit"))} · new members ${String(num(slice, "newMemberMentionLimit"))}`,
        editText: (slice) =>
          `${String(num(slice, "mentionLimit"))} · new ${String(num(slice, "newMemberMentionLimit"))}`,
        parse: (text) => {
          const [members, newMembers] = numbersOf(text);
          return inRange(members ?? null, 1, 20) && inRange(newMembers ?? null, 1, 20)
            ? {
                slice: {
                  mentionLimit: members,
                  newMemberMentionLimit: newMembers,
                },
              }
            : { error: "Give two numbers between 1 and 20, e.g. 5 · new 1." };
        },
      },
    ],
  },
  {
    label: "Links and terms",
    fields: [
      {
        id: "linkHosts",
        label: "Extra allowed link domains",
        keys: ["linkHosts"],
        appliesTo: "all_groups",
        hint: "domains",
        format: (slice) => {
          const hosts = arr(slice, "linkHosts");
          return hosts.length === 0 ? "None" : hosts.join(", ");
        },
        editText: (slice) => arr(slice, "linkHosts").join(", "),
        parse: (text) => {
          const hosts = listOf(text).map((host) => host.toLowerCase());
          return hosts.some((host) => !/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(host))
            ? { error: "Enter domains like example.com, separated by commas." }
            : { slice: { linkHosts: hosts } };
        },
      },
      {
        id: "blockedTerms",
        label: "Group blocked terms",
        keys: ["blockedTerms"],
        appliesTo: "all_groups",
        hint: "terms",
        format: (slice) => {
          const terms = arr(slice, "blockedTerms");
          return terms.length === 0 ? "None" : quoteList(terms);
        },
        editText: (slice) => arr(slice, "blockedTerms").join(", "),
        parse: (text) => ({ slice: { blockedTerms: listOf(text) } }),
      },
    ],
  },
  {
    label: "AutoMod and reports",
    fields: [
      {
        id: "autoModDenials",
        label: "AutoMod trigger",
        keys: ["autoModDenials", "autoModWindowSeconds"],
        appliesTo: "all_groups",
        hint: "Blocked messages · window in seconds",
        format: (slice) =>
          `${String(num(slice, "autoModDenials"))} blocked in ${formatSeconds(num(slice, "autoModWindowSeconds"))}`,
        editText: (slice) =>
          `${String(num(slice, "autoModDenials"))} in ${String(num(slice, "autoModWindowSeconds"))} s`,
        parse: (text) => {
          const [denials, window] = numbersOf(text);
          return inRange(denials ?? null, 1, 100) && inRange(window ?? null, 1, 3_600)
            ? {
                slice: {
                  autoModDenials: denials,
                  autoModWindowSeconds: window,
                },
              }
            : {
                error: "Give 1 to 100 blocked messages in 1 to 3,600 s, e.g. 5 in 60 s.",
              };
        },
      },
      durationField("autoModMuteSeconds", "AutoMod timeout", [1, 28 * DAY], "up to 28 days"),
      countField(
        "autoHoldReports",
        "Auto-hold after reports from",
        [1, 100],
        (count) => `${String(count)} member${count === 1 ? "" : "s"}`,
        "members",
      ),
    ],
  },
  {
    label: "Raid mode",
    fields: [
      {
        id: "raidJoinPerMinute",
        label: "Auto raid mode trigger",
        keys: ["raidJoinPerMinute", "raidJoinMultiplier"],
        appliesTo: "all_groups",
        hint: "Joins a minute · times the hourly average",
        format: (slice) =>
          `${String(num(slice, "raidJoinPerMinute"))} joins a minute and ${String(num(slice, "raidJoinMultiplier"))}× the hourly average`,
        editText: (slice) =>
          `${String(num(slice, "raidJoinPerMinute"))}/min · ${String(num(slice, "raidJoinMultiplier"))}×`,
        parse: (text) => {
          const [perMinute, multiplier] = numbersOf(text);
          return inRange(perMinute ?? null, 1, 100_000) && inRange(multiplier ?? null, 1, 1_000)
            ? {
                slice: {
                  raidJoinPerMinute: perMinute,
                  raidJoinMultiplier: multiplier,
                },
              }
            : {
                error: "Give joins a minute and a multiplier, e.g. 100/min · 10×.",
              };
        },
      },
      durationField("raidDurationSeconds", "Raid mode lasts", [60, 7 * DAY], "1 min to 7 days"),
    ],
  },
];

export const TEMPLATE_FIELDS: readonly TemplateFieldDef[] = TEMPLATE_SECTIONS.flatMap(
  (section) => section.fields,
);

export function templateFieldOf(id: string): TemplateFieldDef | null {
  return TEMPLATE_FIELDS.find((field) => field.id === id) ?? null;
}

/** 字段在模板里的取值切片。 */
export function templateSliceOf(
  field: TemplateFieldDef,
  template: Pick<OpsAutoGroupTemplateWire, TopKey | "moderation">,
): FieldSlice {
  const slice: FieldSlice = {};
  for (const key of field.keys)
    slice[key] = TOP_KEYS.includes(key)
      ? template[key as TopKey]
      : template.moderation[key as keyof OpsModerationWire];
  return slice;
}

/** 字段在本群覆盖里的取值切片；没覆盖 = null。 */
export function overrideSliceOf(
  field: TemplateFieldDef,
  overrides: OpsTemplateOverridesWire,
): FieldSlice | null {
  const slice: FieldSlice = {};
  for (const key of field.keys) {
    const value = TOP_KEYS.includes(key)
      ? overrides[key as TopKey]
      : overrides.moderation?.[key as keyof OpsModerationWire];
    if (value !== undefined) slice[key] = value;
  }
  return Object.keys(slice).length === 0 ? null : slice;
}

/** 两个切片是否相同（模板编辑的「改了哪些字段」）。 */
export function sameSlice(a: FieldSlice, b: FieldSlice): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 把切片写回模板正文（编辑草稿 → 发布）。 */
export function applySlice(
  template: Omit<OpsAutoGroupTemplateWire, "kind" | "version">,
  slice: FieldSlice,
): Omit<OpsAutoGroupTemplateWire, "kind" | "version"> {
  const next = { ...template, moderation: { ...template.moderation } };
  for (const [key, value] of Object.entries(slice)) {
    if (TOP_KEYS.includes(key)) (next as Record<string, unknown>)[key] = value;
    else (next.moderation as unknown as Record<string, unknown>)[key] = value;
  }
  return next;
}

/** 两版模板之间改了哪些字段（版本历史 / Review 弹窗）。 */
export function changedFields(
  before: Pick<OpsAutoGroupTemplateWire, TopKey | "moderation">,
  after: Pick<OpsAutoGroupTemplateWire, TopKey | "moderation">,
): TemplateFieldDef[] {
  return TEMPLATE_FIELDS.filter(
    (field) => !sameSlice(templateSliceOf(field, before), templateSliceOf(field, after)),
  );
}

/** 审计里「Override: 字段 从 → 到」的显示（`from` / `to` 是切片 JSON，模板值 = null）。 */
export function overrideChangeText(field: string, from: string | null, to: string | null): string {
  const def = templateFieldOf(field);
  const show = (json: string | null): string | null => {
    if (json === null) return null;
    if (def === null) return json;
    try {
      return def.format(JSON.parse(json) as FieldSlice);
    } catch {
      return json;
    }
  };
  const before = show(from);
  const after = show(to);
  return `Override: ${def?.label.toLowerCase() ?? field}${before === null ? "" : ` ${before}`} → ${after ?? "template"}`;
}
