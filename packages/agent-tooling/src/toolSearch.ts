import { z } from "zod";

// 核心层 `tool_search`（ADR-0294 §4 / §5，spec `docs/bot/tool-architecture.md` §5）：本 Run 可加载的延迟集非空就出现。
// description 按注册项分组内联可加载的全名；入参二选一——`query` 对延迟集做 BM25（自加 MCP 只回名字、不加载），`names`
// 按全名或 `<id>__*` 整组精确加载。加载项附完整入参 schema、并进该 bot 的已加载集，下一 step 起可直接按真名调用。
// 不做 `tool_call` 代理：真名调用才保得住逐 tool 的 zod 校验、事实表推导与审计名。

export const TOOL_SEARCH_NAME = "tool_search";

/** `query` 每次至多回 8 条（Codex / pi / OpenClaw 同值）。 */
export const TOOL_SEARCH_MAX_HITS = 8;
/** `names` 一次至多加载 20 个（含整组通配展开后），超出按清单序截断（ADR-0294 §5）。 */
export const TOOL_SEARCH_MAX_NAMES = 20;
/** description 里分组名单的总长上限（ADR-0294 §4），超了按组折叠。 */
export const TOOL_SEARCH_LIST_MAX_CHARS = 6000;
/** 自加 MCP 组头里所有者备注的截断长度。 */
const OWNER_NOTE_MAX_CHARS = 80;

/** 整组通配 `<id>__*`。字符类写 `[*]` 不写 `\*`：DeepSeek 拒带反斜杠转义的 pattern。 */
const GROUP_WILDCARD_SUFFIX = "__*";
const NAME_OR_WILDCARD_PATTERN = /^(?:[a-zA-Z0-9_-]{1,128}|[a-z0-9_]{1,64}__[*])$/;

export const ToolSearchInputSchema = z
  .strictObject({
    query: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe(
        `Keywords describing the capability you need. Returns up to ${String(TOOL_SEARCH_MAX_HITS)} matching tools.`,
      ),
    names: z
      .array(z.string().trim().regex(NAME_OR_WILDCARD_PATTERN))
      .min(1)
      .max(TOOL_SEARCH_MAX_NAMES)
      .optional()
      .describe(
        `Exact tool names from the list, or "<group>__*" to load a whole group. At most ${String(TOOL_SEARCH_MAX_NAMES)} tools are loaded per call.`,
      ),
  })
  .refine((input) => (input.query === undefined) !== (input.names === undefined), {
    message: "give either query or names, not both",
  });
export type ToolSearchInput = z.output<typeof ToolSearchInputSchema>;

/** `<id>__*` → id；不是整组通配 → null。 */
export function groupWildcardId(name: string): string | null {
  return name.endsWith(GROUP_WILDCARD_SUFFIX) ? name.slice(0, -GROUP_WILDCARD_SUFFIX.length) : null;
}

const DESCRIPTION_HEAD =
  'Load more tools. The tools listed below are not shown to you until loaded. When you know which tools you need, load them with `names` (exact names, or "<group>__*" for a whole group); otherwise search with `query` keywords. Loaded tools come back with their input schema and are callable by their real name from your next step on; they stay loaded for later conversations. Only call tools that are shown to you or were returned here.\nLoadable tools by group:\n';

/** 名单里的一组（一个注册项：内置包或 connector）。 */
export interface ToolSearchGroup {
  readonly id: string;
  /** 官方组的显示名（组头括号里）。 */
  readonly title?: string;
  /** 自加 MCP：所有者备注（组头只用它，不用 server 的 description）。 */
  readonly ownerNote?: string;
  /**
   * 多连接的 connector：本 bot 授予了的连接别名（ADR-0294 §4 组头「connections: work, personal」）。只有一个连接时不列——别名与
   * 外部账号的对应写在系统提示的连接名单里。
   */
  readonly connections?: readonly string[];
  /**
   * 超长时的折叠次序（ADR-0294 §4）：`owner`（自加 MCP）先折，`connector`（官方 connector 与执行端）后折，`never`（核心、
   * 账户、venue）不折。
   */
  readonly fold: "never" | "connector" | "owner";
  /** 组内可加载的全名，清单序。 */
  readonly names: readonly string[];
}

/** description 的最坏长度（名单写满上限）：常驻集定额按它计 `tool_search` 的体积。 */
export const TOOL_SEARCH_DESCRIPTION_MAX_CHARS =
  DESCRIPTION_HEAD.length + TOOL_SEARCH_LIST_MAX_CHARS;

/** description：固定说明 + 分组名单（{@link toolSearchListing}）。 */
export function toolSearchDescription(groups: readonly ToolSearchGroup[]): string {
  return DESCRIPTION_HEAD + toolSearchListing(groups);
}

/**
 * 分组名单：每组一行「组头: 全名, …」，组序与组内序都按清单序（同一授予下逐字不变）。总长超
 * {@link TOOL_SEARCH_LIST_MAX_CHARS} 时先折自加 MCP 组、再折官方组，各按组内 tool 数从多到少，折成「组头: N tools, load with
 * names: ["<id>__*"]」；`never` 组不折（装配期断言它们写得下）。
 */
export function toolSearchListing(groups: readonly ToolSearchGroup[]): string {
  const present = groups.filter((group) => group.names.length > 0);
  const folded = new Set<string>();
  const render = () =>
    present
      .map((group) =>
        folded.has(group.id)
          ? `${groupHeader(group)}: ${String(group.names.length)} tools, load with names: ["${group.id}${GROUP_WILDCARD_SUFFIX}"]`
          : `${groupHeader(group)}: ${group.names.join(", ")}`,
      )
      .join("\n");
  const foldOrder = (["owner", "connector"] as const).flatMap((fold) =>
    present
      .filter((group) => group.fold === fold)
      .map((group, index) => ({ group, index }))
      .sort((a, b) => b.group.names.length - a.group.names.length || a.index - b.index)
      .map(({ group }) => group.id),
  );
  let listing = render();
  for (const id of foldOrder) {
    if (listing.length <= TOOL_SEARCH_LIST_MAX_CHARS) break;
    folded.add(id);
    listing = render();
  }
  return listing;
}

function groupHeader(group: ToolSearchGroup): string {
  const connections =
    group.connections !== undefined && group.connections.length > 1
      ? `; connections: ${group.connections.join(", ")}`
      : "";
  if (group.title !== undefined) return `${group.id} (${group.title}${connections})`;
  if (group.ownerNote !== undefined && group.ownerNote !== "") {
    const note =
      group.ownerNote.length > OWNER_NOTE_MAX_CHARS
        ? `${group.ownerNote.slice(0, OWNER_NOTE_MAX_CHARS)}…`
        : group.ownerNote;
    return `${group.id} (owner note: ${JSON.stringify(note)}${connections})`;
  }
  return connections === "" ? group.id : `${group.id} (${connections.slice(2)})`;
}

export interface SearchableTool {
  readonly name: string;
  readonly description: string;
}

/** BM25 常用参数（Lucene 缺省）。 */
const BM25_K1 = 1.2;
const BM25_B = 0.75;

/**
 * 对 name + description 做 BM25（调用方定 description 里放什么：自加 MCP 只放所有者备注），回分数 > 0 的前 {@link TOOL_SEARCH_MAX_HITS} 条（同分按声明序）。查询里出现完整
 * 限定名的那条恒排第一（强匹配）。
 */
export function searchTools<T extends SearchableTool>(tools: readonly T[], query: string): T[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [];
  const docs = tools.map((tool) => tokenize(`${tool.name} ${tool.description}`));
  const averageLength = docs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(docs.length, 1);
  const idf = new Map(
    terms.map((term) => {
      const containing = docs.filter((doc) => doc.includes(term)).length;
      return [term, Math.log(1 + (docs.length - containing + 0.5) / (containing + 0.5))];
    }),
  );
  const exact = new Set(query.toLowerCase().split(/\s+/));
  return tools
    .map((tool, index) => {
      const doc = docs[index] ?? [];
      const score = terms.reduce((sum, term) => {
        const frequency = doc.filter((token) => token === term).length;
        if (frequency === 0) return sum;
        const norm = BM25_K1 * (1 - BM25_B + (BM25_B * doc.length) / averageLength);
        return sum + ((idf.get(term) ?? 0) * frequency * (BM25_K1 + 1)) / (frequency + norm);
      }, 0);
      return { tool, index, score, exact: exact.has(tool.name.toLowerCase()) };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) =>
      a.exact !== b.exact ? (a.exact ? -1 : 1) : b.score - a.score || a.index - b.index,
    )
    .slice(0, TOOL_SEARCH_MAX_HITS)
    .map((entry) => entry.tool);
}

/** 小写、按非字母数字切（`hl__get_candles` → hl / get / candles）；CJK 逐字成词。 */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .flatMap((word) => (/\p{Script=Han}/u.test(word) ? [...word] : [word]))
    .filter((word) => word !== "");
}
