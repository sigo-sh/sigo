import { TOOL_SEARCH_NAME } from "./toolSearch";

// tool 的传输（ADR-0294 §7，SIGLA-2389）：延迟集、授予过滤、搜索、污染登记都在 Sigla 侧，provider 只决定「本 step 的 tool 怎么交给模型」。
// - `anthropic_deferred`：本 Run 可加载的延迟 tool 带 `defer_loading` 随请求发送，模型看不到它们的定义；`tool_search` 的结果给每个加载项
//   一个 `tool_reference`，API 在历史里就地展开。延迟定义的增减不动缓存前缀（spike `docs/spikes/connector-native-defer`）。
// - `active_tools`：只发本 step 可见的，加载一次改一次 tools 数组（前缀失效一次）。DeepSeek / OpenRouter / 自定义端点与 OpenAI 都走它：
//   OpenAI 的 client 执行 `tool_search` 没能实测（见 FINDINGS），ADR-0294 §7 的规则是不成立即退回。

export type ToolTransport = "anthropic_deferred" | "active_tools";

/** Anthropic Messages 协议：唯一走原生延迟的接入协议。 */
export const ANTHROPIC_MESSAGES_PROTOCOL = "anthropic-messages";

/** 模型接入方给的能力（provider 目录项即满足）：只读接入协议。 */
export interface ProviderCapability {
  readonly protocol: string;
}

/**
 * 按候选的接入协议定传输：同一次调用里故障切换的候选各按各的走。自定义端点没有目录协议，传 `null`（走 `active_tools`）。
 */
export function toolTransportOf(capability: ProviderCapability | null): ToolTransport {
  return capability?.protocol === ANTHROPIC_MESSAGES_PROTOCOL
    ? "anthropic_deferred"
    : "active_tools";
}

/** 一个 step 的 tool 暴露：各传输从这里取自己要的那份。 */
export interface ToolExposure {
  /** `active_tools` 发的：直出 + 当前已加载 + `tool_search`（= 注册表的 `visibleTools`）。 */
  readonly visible: ReadonlySet<string>;
  /**
   * `anthropic_deferred` 按普通 tool 发的：直出、`tool_search`、Run 开始时的已加载集。Run 中途新加载的不升格——定义从延迟改成
   * 普通会让整段前缀失效，靠 `tool_reference` 就够用。下一个 Run 再按快照升格（前缀在 Run 边界失效一次）。
   */
  readonly eager: ReadonlySet<string>;
  /** `anthropic_deferred` 带 `defer_loading` 发的：其余本 Run 可加载的。`tool_search` 不在本 step 可见集里时为空（全延迟会被拒）。 */
  readonly deferred: ReadonlySet<string>;
  /**
   * 本 step 允许执行的：两种传输里模型都可能看得到定义的。可加载但没加载的不在里面——模型被强制或臆造调用时由 Sigla 拒掉
   *（`anthropic_deferred` 下 provider 不拦，spike Q3），自加 MCP 的污染因此只能来自一次 `tool_search` 加载。
   */
  readonly callable: ReadonlySet<string>;
}

export function planToolExposure(input: {
  /** 注册表的 `visibleTools`（按当前已加载集）。 */
  readonly visible: readonly string[];
  /** 注册表的 `loadableToolNames`：本 Run 可加载的延迟集。 */
  readonly loadable: readonly string[];
  /** 当前已加载集。 */
  readonly loaded: ReadonlySet<string>;
  /** Run 开始时的已加载集。 */
  readonly runStartLoaded: ReadonlySet<string>;
}): ToolExposure {
  const visible = new Set(input.visible);
  const loadable = new Set(input.loadable);
  const eager = new Set<string>();
  for (const name of input.visible) {
    // 中途新加载的（在当前已加载集、不在快照里）留在延迟段
    if (!input.loaded.has(name) || input.runStartLoaded.has(name)) eager.add(name);
  }
  // 快照里的在 Run 中途被淘汰：本 Run 照样按普通 tool 发，保前缀不变
  for (const name of input.runStartLoaded) {
    if (loadable.has(name)) eager.add(name);
  }
  const deferred = new Set<string>();
  if (visible.has(TOOL_SEARCH_NAME)) {
    for (const name of input.loadable) if (!eager.has(name)) deferred.add(name);
  }
  return { visible, eager, deferred, callable: new Set([...visible, ...eager]) };
}

/** 交给 harness 的 `activeTools`：各传输要用的并集，按传输裁剪归模型侧的包装（`toolTransportModel`）。 */
export function exposureActiveTools(exposure: ToolExposure): string[] {
  return [...new Set([...exposure.visible, ...exposure.eager, ...exposure.deferred])];
}
