// 远端 MCP 的纯函数（ADR-0288 §9，SIGLA-2399）：叠加层的 schema 哈希、结果转成 Sigla 外壳里的文本。不依赖 SDK：入参是 `tools/list` /
// `tools/call` 的线上形状（宽松读）。

/** 一个远端 tool 在 `tools/list` 里的样子（只取冻结要比的三项）。 */
export interface McpRemoteTool {
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema?: unknown;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
  );
}

/**
 * 冻结用的哈希：name + description + inputSchema，键按字典序递归排序后序列化再 SHA-256（`sha256:` + hex）。server 改了描述或
 * 入参（哪怕只改措辞）都算漂移——description 也会被模型读到（虽然 Sigla 覆写，但改动本身说明 tool 语义可能变了）。
 */
export async function mcpToolSchemaHash(tool: McpRemoteTool): Promise<string> {
  const canonical = JSON.stringify(
    sortKeys({
      name: tool.name,
      description: tool.description ?? "",
      inputSchema: tool.inputSchema ?? null,
    }),
  );
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)),
  );
  return `sha256:${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** v1 丢弃的内容类型（ADR-0288 §9）：结果里注明丢了什么。 */
export const MCP_OMITTED_CONTENT = ["image", "audio", "resource"] as const;
export type McpOmittedContent = (typeof MCP_OMITTED_CONTENT)[number];

export interface McpResultText {
  /** `structuredContent` 优先（JSON 序列化），其次各 text 块按序拼接；都没有为空串。 */
  readonly text: string;
  /** 被丢掉的内容类型（去重、按出现先后）。 */
  readonly omitted: readonly McpOmittedContent[];
  /** server 标了 `isError`（tool 级错误，不是协议错误）。 */
  readonly isError: boolean;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `tools/call` 的结果 → 文本 + 丢弃清单（ADR-0288 §9）。`resource_link` 算 resource。 */
export function mcpResultText(result: unknown): McpResultText {
  if (!isRecord(result)) return { text: "", omitted: [], isError: true };
  const omitted: McpOmittedContent[] = [];
  const texts: string[] = [];
  for (const block of Array.isArray(result["content"]) ? result["content"] : []) {
    if (!isRecord(block)) continue;
    const type = block["type"];
    if (type === "text" && typeof block["text"] === "string") texts.push(block["text"]);
    else if (type === "image" || type === "audio") omitted.push(type);
    else if (type === "resource" || type === "resource_link") omitted.push("resource");
  }
  const structured = result["structuredContent"];
  return {
    text: isRecord(structured) ? JSON.stringify(structured) : texts.join("\n\n"),
    omitted: [...new Set(omitted)],
    isError: result["isError"] === true,
  };
}

/** 从结构化结果或 JSON 文本里取一个顶层字符串字段（写的结果拿对象 id 用）；取不到为 null。 */
export function mcpResultJson(result: unknown): Readonly<Record<string, unknown>> | null {
  if (!isRecord(result)) return null;
  if (isRecord(result["structuredContent"])) return result["structuredContent"];
  const { text } = mcpResultText(result);
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** 叠加层里一个下线的 tool：远端不见了（`observed` 为 null）或哈希对不上。 */
export interface McpOverlayDrift {
  readonly tool: string;
  readonly remote: string;
  readonly expected: string;
  readonly observed: string | null;
}

/**
 * Run 内首次连接时比对叠加层（ADR-0291 §3.4）：远端 `tools/list` 里白名单 tool 的 name + description + inputSchema 哈希须与冻结值全等，
 * 不一致即下线。其余远端 tool 不看（白名单外的不放出去）。
 */
export async function mcpOverlayDrift(
  overlay: Readonly<Record<string, { readonly remote: string; readonly schemaHash: string }>>,
  remoteTools: readonly McpRemoteTool[],
): Promise<McpOverlayDrift[]> {
  const byName = new Map(remoteTools.map((tool) => [tool.name, tool]));
  const drift: McpOverlayDrift[] = [];
  for (const [tool, entry] of Object.entries(overlay)) {
    const remote = byName.get(entry.remote);
    const observed = remote === undefined ? null : await mcpToolSchemaHash(remote);
    if (observed !== entry.schemaHash) {
      drift.push({ tool, remote: entry.remote, expected: entry.schemaHash, observed });
    }
  }
  return drift;
}
