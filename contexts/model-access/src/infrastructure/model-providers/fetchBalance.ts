import { z } from "zod";

import type { ModelProvider, PresetProvider, ProviderRegion } from "@sigla/agent-tooling";

import type { CredentialBalance } from "../../domain/value-objects/model/credentialBalance";
import { providerBaseUrl, type ProviderTransport } from "./providerClient";

const BALANCE_TIMEOUT_MS = 8_000;

// OpenRouter `GET /api/v1/key`（https://openrouter.ai/docs/api-reference/limits）：`limit_remaining` 为
// null = 这把 key 没设上限。
const OpenRouterKeySchema = z.object({
  data: z.object({ limit_remaining: z.number().nullable() }),
});

// DeepSeek `GET /user/balance`（https://api-docs.deepseek.com/api/get-user-balance）：金额是十进制字符串。
const DeepSeekBalanceSchema = z.object({
  balance_infos: z.array(z.object({ currency: z.string(), total_balance: z.string() })),
});

// Kimi `GET /v1/users/me/balance`（https://platform.kimi.ai/docs/api/balance；中国区实测 200，SIGLA-1987 §5）：
// `data.available_balance` 是 JSON number，币种随区域——中国区人民币、国际区美元。
const KimiBalanceSchema = z.object({ data: z.object({ available_balance: z.number() }) });

const KIMI_CURRENCY: Readonly<Record<ProviderRegion, string>> = { cn: "CNY", intl: "USD" };

/** 有余额端点的服务商（与目录 `balance: "api"` 一致）。 */
export function hasBalanceEndpoint(
  provider: ModelProvider,
): provider is "openrouter" | "deepseek" | "kimi" {
  return provider === "openrouter" || provider === "deepseek" || provider === "kimi";
}

/**
 * 设置页现查余额（不存，SIGLA-1648 §1.2）。OpenRouter / DeepSeek / Kimi 有这类端点；其余 provider 与任何失败
 * 一律 null——余额只是展示，查不到不影响凭证本身。`region` 是凭证存下的区域：Kimi 两区的 key 互不通用，
 * 必须查它归属的那一区（传 null 会落到国际区，中国区 key 在那边 401）。
 */
export async function fetchBalance(
  provider: PresetProvider,
  apiKey: string,
  region: ProviderRegion | null,
  transport: ProviderTransport,
): Promise<CredentialBalance | null> {
  if (!hasBalanceEndpoint(provider)) return null;
  const path =
    provider === "openrouter"
      ? "/key"
      : provider === "kimi"
        ? "/users/me/balance"
        : "/user/balance";
  try {
    const response = await (transport.fetch ?? fetch)(
      providerBaseUrl(provider, region, transport) + path,
      {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS),
      },
    );
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (provider === "openrouter") {
      const parsed = OpenRouterKeySchema.safeParse(body);
      if (!parsed.success) return null;
      const remaining = parsed.data.data.limit_remaining;
      // JSON number → 十进制字符串只为展示，不参与算术
      return remaining === null
        ? { kind: "unlimited" }
        : { kind: "amounts", amounts: [{ currency: "USD", amount: String(remaining) }] };
    }
    if (provider === "kimi") {
      const parsed = KimiBalanceSchema.safeParse(body);
      if (!parsed.success) return null;
      return {
        kind: "amounts",
        amounts: [
          {
            currency: KIMI_CURRENCY[region ?? "intl"],
            // JSON number → 十进制字符串只为展示，不参与算术
            amount: String(parsed.data.data.available_balance),
          },
        ],
      };
    }
    const parsed = DeepSeekBalanceSchema.safeParse(body);
    if (!parsed.success) return null;
    return {
      kind: "amounts",
      amounts: parsed.data.balance_infos.map((info) => ({
        currency: info.currency,
        amount: info.total_balance,
      })),
    };
  } catch {
    return null;
  }
}
