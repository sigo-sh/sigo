import {
  groupWildcardId,
  searchTools,
  TOOL_SEARCH_MAX_NAMES,
  toolInputJsonSchema,
  ToolSearchInputSchema,
  type TaintSource,
  type ToolContract,
  type ToolRegistry,
  type ToolScope,
} from "@sigla/agent-tooling";

import { admitLoadedTools, type LoadedToolEntry, type LoadedToolLimits } from "./loadedToolSet";

// `tool_search` 用例（ADR-0294 §5 / §6）：在本 Run 可用的延迟集里按 `query`（BM25）或 `names`（全名 / 整组通配）选出要加载的，
// 过已加载集的限额与 LRU，命中项附完整入参 schema 回给模型；调用方把 `admitted` 并进该 bot 的已加载集、`evicted` 移出并写审计，
// 下一 step 起放给模型（`activeTools` 或原生延迟的 `tool_reference`，ADR-0294 §7）。纯计算，不碰存储。
//
// 自加 MCP（`source: owner`）不经关键词加载：`query` 命中只回名字（`mcpCandidates`），BM25 也只索引名字与所有者备注；加载即
// 污染（ADR-0293 §5），所以只能来自一次 `names` 指名。

export interface ToolSearchLoadedState {
  /** 该 bot 现在的已加载集。 */
  readonly current: readonly LoadedToolEntry[];
  /** 本 Run 调用过的 tool：不淘汰。 */
  readonly protectedTools: ReadonlySet<string>;
  readonly now: string;
  readonly limits?: LoadedToolLimits;
}

export interface ToolSearchOutcome {
  /** 回给模型的结果。 */
  readonly output: unknown;
  /** 新进已加载集的。 */
  readonly admitted: readonly string[];
  /** 为腾地方被淘汰的（调用方移出并写审计）。 */
  readonly evicted: readonly LoadedToolEntry[];
  /**
   * 自加 MCP 加载即污染（ADR-0293 §5）：本次结果里交给模型的所有者 MCP tool（含早已在已加载集里的——结果照样带 server 的说明），
   * 各记一条 `mcp` 来源。在 Sigla 返回加载结果这一刻登记，
   * 与 provider 怎么把定义交给模型（`activeTools` 或 `tool_reference`，ADR-0294 §7）无关。
   */
  readonly taintSources: readonly TaintSource[];
  readonly errorCode: "invalid_input" | null;
}

const LOADED_MESSAGE = "These tools are loaded; call them by name from your next step.";

export function runToolSearch(
  registry: ToolRegistry,
  input: unknown,
  scope: ToolScope,
  loadedState: ToolSearchLoadedState,
): ToolSearchOutcome {
  const parsed = ToolSearchInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      output: {
        error: "invalid_input",
        message: `Give either query (1–200 characters of keywords) or names (1–${String(TOOL_SEARCH_MAX_NAMES)} exact tool names or "<group>__*"), not both.`,
      },
      admitted: [],
      evicted: [],
      taintSources: [],
      errorCode: "invalid_input",
    };
  }
  const loadable = registry.loadableToolNames(scope).map((name) => registry.mustContract(name));
  const selection =
    parsed.data.names === undefined
      ? selectByQuery(registry, loadable, parsed.data.query ?? "")
      : selectByNames(registry, loadable, parsed.data.names);

  const admission = admitLoadedTools({
    current: loadedState.current,
    incoming: selection.load.map((tool) => tool.name),
    protectedTools: loadedState.protectedTools,
    tokensOf: (name) => registry.definitionTokens(name),
    now: loadedState.now,
    ...(loadedState.limits === undefined ? {} : { limits: loadedState.limits }),
  });
  const rejected = new Set(admission.rejected);
  const tools = selection.load.filter((tool) => !rejected.has(tool.name));

  const notes: string[] = [];
  if (tools.length > 0) notes.push(LOADED_MESSAGE);
  if (selection.mcpCandidates.length > 0) {
    notes.push(
      "mcpCandidates are tools from the user's own MCP servers; they are not loaded by a search. If one is what you need, load it with names.",
    );
  }
  if (selection.truncated !== null) notes.push(selection.truncated);
  if (selection.notFound.length > 0) {
    notes.push(
      `Not loadable here: ${selection.notFound.join(", ")}. Use names from the list in this tool's description.`,
    );
  }
  if (admission.rejected.length > 0) {
    notes.push(
      `Not loaded because the loaded-tool limit is reached by tools already used in this run: ${admission.rejected.join(", ")}. Use the tools you have.`,
    );
  }
  if (tools.length === 0 && selection.mcpCandidates.length === 0 && notes.length === 0) {
    notes.push(
      `No loadable tool matches. Loadable tools: ${loadable.map((tool) => tool.name).join(", ") || "none"}.`,
    );
  }

  return {
    output: {
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: toolInputJsonSchema(tool),
      })),
      ...(selection.mcpCandidates.length > 0 ? { mcpCandidates: selection.mcpCandidates } : {}),
      message: notes.join(" "),
    },
    admitted: admission.admitted,
    evicted: admission.evicted,
    taintSources: tools.flatMap(({ name }): TaintSource[] => {
      const registration = registry.registration(name);
      return registration !== undefined &&
        "source" in registration &&
        registration.source === "owner"
        ? [{ kind: "mcp", connector: registration.id, ref: name }]
        : [];
    }),
    errorCode: null,
  };
}

interface Selection {
  /** 要加载的（附 schema 回给模型），清单序或相关度序。 */
  readonly load: readonly ToolContract[];
  /** 自加 MCP 的关键词命中：只回名字。 */
  readonly mcpCandidates: readonly string[];
  readonly notFound: readonly string[];
  /** 整组通配超出上限的说明；没截断 → null。 */
  readonly truncated: string | null;
}

/** BM25：官方 tool 索引全名 + description；自加 MCP 只索引全名 + 所有者备注，不索引 server 的 description（ADR-0294 §5）。 */
function selectByQuery(
  registry: ToolRegistry,
  loadable: readonly ToolContract[],
  query: string,
): Selection {
  const documents = loadable.map((tool) => {
    const registration = registry.registration(tool.name);
    const owner =
      registration !== undefined && "source" in registration && registration.source === "owner";
    return {
      name: tool.name,
      description: owner ? (registration.ownerNote ?? "") : tool.description,
      tool,
      owner,
    };
  });
  const hits = searchTools(documents, query);
  return {
    load: hits.filter((hit) => !hit.owner).map((hit) => hit.tool),
    mcpCandidates: hits.filter((hit) => hit.owner).map((hit) => hit.name),
    notFound: [],
    truncated: null,
  };
}

/** 全名或 `<id>__*` 整组通配，精确加载、不打分；一次至多 {@link TOOL_SEARCH_MAX_NAMES} 个，超出按清单序截断。 */
function selectByNames(
  registry: ToolRegistry,
  loadable: readonly ToolContract[],
  names: readonly string[],
): Selection {
  const byName = new Map(loadable.map((tool) => [tool.name, tool]));
  const picked: ToolContract[] = [];
  const notFound: string[] = [];
  for (const name of names) {
    const group = groupWildcardId(name);
    const exact = byName.get(name);
    const matches =
      group !== null
        ? loadable.filter((tool) => registry.registrationOf(tool.name) === group)
        : exact === undefined
          ? []
          : [exact];
    if (matches.length === 0) notFound.push(name);
    for (const tool of matches) if (!picked.includes(tool)) picked.push(tool);
  }
  const load = picked.slice(0, TOOL_SEARCH_MAX_NAMES);
  const dropped = picked.slice(TOOL_SEARCH_MAX_NAMES).map((tool) => tool.name);
  return {
    load,
    mcpCandidates: [],
    notFound,
    truncated:
      dropped.length === 0
        ? null
        : `Only ${String(TOOL_SEARCH_MAX_NAMES)} tools load per call; not loaded: ${dropped.join(", ")}. Load them by name in another call if needed.`,
  };
}
