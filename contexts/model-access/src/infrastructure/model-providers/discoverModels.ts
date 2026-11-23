import { z } from "zod";

import { noRedirectFetch, type ProviderTransport } from "./providerClient";

const DISCOVER_TIMEOUT_MS = 10_000;
/** 只为表单列可选项；比它多的端点（如 OpenRouter）用户可以手填。 */
const DISCOVER_MAX_MODELS = 500;

// OpenAI 兼容的 `GET /models`：`{ data: [{ id }] }`。多余字段放过。
const ModelListSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1).max(128) })),
});

/**
 * 探测自定义端点的 `GET {baseUrl}/models`（SIGLA-1996）：任何失败（没有这个接口、3xx、超时、形状不对）都回空列表，表单转手填，不报错挡路。
 * 列出来的模型不代表支持 tool，保存时仍逐个验活。出站同样不跟随重定向。
 */
export async function discoverEndpointModels(
  baseUrl: string,
  apiKey: string,
  transport: ProviderTransport,
): Promise<string[]> {
  try {
    const response = await noRedirectFetch(transport)(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(DISCOVER_TIMEOUT_MS),
    });
    if (!response.ok) return [];
    const parsed = ModelListSchema.safeParse(await response.json());
    if (!parsed.success) return [];
    const ids = [...new Set(parsed.data.data.map((model) => model.id))];
    return ids.sort((a, b) => a.localeCompare(b)).slice(0, DISCOVER_MAX_MODELS);
  } catch {
    return [];
  }
}
