import { z } from "zod";

// 污染来源（ADR-0292 §1，SIGLA-2387）：让一个 Run 成为污染 Run 的那些外部内容的出处。只记出处与对方对象 id / URL，不存正文；
// 集合非空即污染，随 Run / 摘要 / 归档 / 审批持久、沿上下文传递。零运行时依赖之外只用 zod，本文件经 `.` 门进两壳（确认卡列来源）。
// SIG-87：词表、判定与解析从 bot 下沉到 agent-tooling（bot 的 tool 与 trade-execution 的 HL tool 共用）；各来源的构造 helper 留在 bot。

/**
 * 来源种类。前七种照 ADR-0292 §1；`webhook` = 外部来件的其余内容（ADR-0305 §5，`ref` = 来件 id，不记正文）；`unattributed` 是判定命中却追不到出处的兜底（用户自己敲了形似包装标记的串、Routine 的来源 Run 已删、
 * 迁移前的存量污染行）——「缺失按污染算」要有一个可列在卡上的项。`skill` / `skill_import`（ADR-0307 §5.1，SIGLA-2486）：Run 加载了
 * 不可信 skill 版本（`ref` = `<skillId>@<version>`）/ 版本经导入通道进库（`ref` = `<文件名或 paste> <SHA-256>`）。`channel`（ADR-0306 §6，SIGLA-2470）：
 * 从 Channel 进来的第三方内容（Telegram 转发 / 外部引用 / 不属于本线程的引用片段），`ref` = 那条 Telegram 消息的 id；所有者亲手打的话不记。
 */
export const TAINT_SOURCE_KINDS = [
  "web",
  "venue_text",
  "connector",
  "mcp",
  "computer",
  "desktop",
  "custom_endpoint",
  "webhook",
  "unattributed",
  "skill",
  "skill_import",
  "channel",
] as const;
export type TaintSourceKind = (typeof TAINT_SOURCE_KINDS)[number];

/** `ref` 上限：对方对象 id / URL / 域名，不是正文。 */
export const TAINT_SOURCE_REF_MAX_CHARS = 256;

/** 一个 Run 至多记这么多条来源（按首次出现保序去重，超出的丢弃；判定只看非空，丢弃不影响污染位）。 */
export const TAINT_SOURCES_MAX = 32;

export const TaintSourceSchema = z.strictObject({
  kind: z.enum(TAINT_SOURCE_KINDS),
  /** connector id（如 `hl`）；网页 / 云电脑 / 桌面 / 端点 / 兜底不带。 */
  connector: z.string().min(1).max(64).optional(),
  /** 连接别名（ADR-0288 §5）：该 connector 有多个连接时才带。 */
  connection: z.string().min(1).max(64).optional(),
  ref: z.string().max(TAINT_SOURCE_REF_MAX_CHARS),
});
export type TaintSource = z.infer<typeof TaintSourceSchema>;

export const TaintSourcesSchema = z.array(TaintSourceSchema).max(TAINT_SOURCES_MAX);

/** 追不到出处的污染（见 {@link TAINT_SOURCE_KINDS}）。 */
export const UNATTRIBUTED_TAINT_SOURCE: TaintSource = { kind: "unattributed", ref: "" };

function keyOf(source: TaintSource): string {
  return JSON.stringify([source.kind, source.connector ?? "", source.connection ?? "", source.ref]);
}

/** 按首次出现保序去重合并，至多 {@link TAINT_SOURCES_MAX} 条。有具体出处时去掉兜底项（它只在追不到任何出处时才有意义）。 */
export function mergeTaintSources(...groups: readonly (readonly TaintSource[])[]): TaintSource[] {
  const seen = new Set<string>();
  const merged: TaintSource[] = [];
  for (const group of groups) {
    for (const source of group) {
      const key = keyOf(source);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(source);
    }
  }
  const attributed = merged.filter((source) => source.kind !== "unattributed");
  return (attributed.length > 0 ? attributed : merged).slice(0, TAINT_SOURCES_MAX);
}

/**
 * 这组来源让写意图带 `tainted_context` 吗：除 `custom_endpoint` 以外有任何一条。端点来源只出现在审批 / 确认卡的来源列表里（让所有者
 * 看到「这次回答出自自定义端点」），判定另走 Run 的端点来源位与 `custom_endpoint` 理由码（ADR-0241 §5、ADR-0242 §14，不传递），
 * 不进 Run / 摘要 / 归档的污染集合。
 */
export function taintsContext(sources: readonly TaintSource[]): boolean {
  return sources.some((source) => source.kind !== "custom_endpoint");
}

/** `ref` 裁到上限（按码点，不切开代理对）。 */
export function taintRef(ref: string): string {
  const chars = Array.from(ref.trim());
  return chars.length <= TAINT_SOURCE_REF_MAX_CHARS
    ? chars.join("")
    : chars.slice(0, TAINT_SOURCE_REF_MAX_CHARS).join("");
}

/** 线上 / 落库读回的来源数组：坏形状的项丢弃（展示用，不参与判定）。 */
export function parseTaintSources(value: unknown): TaintSource[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = TaintSourceSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** connector id → 展示名（专有名词，不进 i18n）；目录外的 id 原样显示。 */
const CONNECTOR_DISPLAY_NAMES: Readonly<Record<string, string>> = { hl: "Hyperliquid" };

/**
 * 确认卡上一条来源除种类以外的说明段（两壳共用，种类名由壳翻译）：connector 展示名 · 连接别名 · 对方对象，空段略去。
 * 例：`{ kind: "connector", connector: "gmail", connection: "work", ref: "alerts@x.com" }` → `["gmail", "work", "alerts@x.com"]`。
 */
export function taintSourceDetails(source: TaintSource): string[] {
  const connector =
    source.connector === undefined
      ? undefined
      : Object.hasOwn(CONNECTOR_DISPLAY_NAMES, source.connector)
        ? CONNECTOR_DISPLAY_NAMES[source.connector]
        : source.connector;
  return [connector, source.connection, source.ref].filter(
    (part): part is string => part !== undefined && part !== "",
  );
}
