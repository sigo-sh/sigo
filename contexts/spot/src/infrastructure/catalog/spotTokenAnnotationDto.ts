/**
 * Spot Token Annotation —— HL 未文档化的 `tokenAnnotation` info 请求解码（SIGLA-1268）。
 *
 * 官方前端对 Spot Token Links 写死表未命中的 base token 兜底查询 `{type:"tokenAnnotation",
 * token:<tokenIndex>}`，response `{category,description} | null`；`description` 是 `k:v|k:v`
 * 自编码串，官方解析出 `d`(描述，本票不展示)/`x`/`t`(telegram)/`w`(website) 四键。
 *
 * 该端点**官方 info-endpoint 文档未收录**（`/for-developers/api/info-endpoint` 与其 `/spot` 子页
 * 均无 `tokenAnnotation`；实测 2026-10-09/10-12，testnet/mainnet 全量 token 当前均回 `null`——
 * 写入侧只见 perp 部署者 UI 的 `setPerpAnnotation`，spot 侧 setter 未知）。`@nktkas/hyperliquid`
 * SDK 没有对应的 typed 方法（有 `perpAnnotation` 但没有 `tokenAnnotation`），故经 `InfoClient`
 * 公开的 `config_.transport` 转发——这是 SDK 内部 typed 方法走的同一条路径，不是绕开 SDK 另起
 * fetch；端点形状靠实测固定，解析必须防御：`null` / 请求失败 / 解析不出链接都降级为「无链接」，
 * 不得阻塞头部渲染。
 */
import type { InfoClient } from "@nktkas/hyperliquid";

import { sanitizeExternalLink, type SpotTokenLinks } from "@sigla/shared-kernel";

/** `tokenAnnotation` 的 response 形状（官方未文档化，字段按实测固定）。 */
export interface SpotTokenAnnotationResponse {
  readonly category: string;
  readonly description: string;
}

/** `description` 里 `k:v` 分段解析：只认第一个 `:`，没有 `:` 的分段整段丢弃。 */
function parseDescriptionFields(description: string): ReadonlyMap<string, string> {
  const fields = new Map<string, string>();
  for (const segment of description.split("|")) {
    const separatorIndex = segment.indexOf(":");
    if (separatorIndex === -1) continue;
    fields.set(segment.slice(0, separatorIndex), segment.slice(separatorIndex + 1));
  }
  return fields;
}

/**
 * `description` → 外链组；三键都解不出有效外链（或 `description` 本身为空串）时返回
 * `undefined`，与 Spot Token Links 写死表未命中同一降级口径。
 */
export function decodeTokenAnnotationLinks(description: string): SpotTokenLinks | undefined {
  const fields = parseDescriptionFields(description);
  const x = sanitizeExternalLink(fields.get("x"));
  const telegram = sanitizeExternalLink(fields.get("t"));
  const website = sanitizeExternalLink(fields.get("w"));
  if (x === undefined && telegram === undefined && website === undefined) return undefined;
  return {
    ...(x !== undefined ? { x } : {}),
    ...(telegram !== undefined ? { telegram } : {}),
    ...(website !== undefined ? { website } : {}),
  };
}

/**
 * `tokenAnnotation` 的裸 info 请求：SDK 无 typed 方法，走 `InfoClient` 公开的
 * `config_.transport.request`（内部 typed 方法同一条路径）。响应形状未文档化，运行期防御
 * 解析——非预期形状一律当 `null` 处理，不抛错。
 */
export async function requestTokenAnnotation(
  client: InfoClient,
  tokenIndex: number,
  signal?: AbortSignal,
): Promise<SpotTokenAnnotationResponse | null> {
  const response = await client.config_.transport.request<SpotTokenAnnotationResponse | null>(
    "info",
    { type: "tokenAnnotation", token: tokenIndex },
    signal,
  );
  if (response === null || typeof response !== "object") return null;
  if (typeof response.description !== "string") return null;
  return response;
}
