import type { ModelProvider } from "@sigla/agent-tooling";
import { deriveWsTicketKey, parseKek, type KekRing } from "@sigla/bot/server";
import { deriveDesktopNodeKey } from "@sigla/execution-target/server";
import type { ProviderTransport } from "@sigla/model-access/server";

import type { Env } from "../bindings";

/**
 * Secrets Store → 凭证 KEK 钥匙圈（SIGLA-1655）：只包模型凭证与连接密钥信封（SIG-82）。每次用到现读，不在 DO 内存里
 * 缓存：Secrets Store 改值无需发版，缓存会让轮换后的旧值活到 DO 被驱逐为止。读失败 / 格式不对直接抛（`CredentialKekError`），由路由回 500。
 */
export async function readKekRing(env: Env): Promise<KekRing> {
  const current = await parseKek(await env.CREDENTIAL_KEK.get());
  if (env.CREDENTIAL_KEK_PREVIOUS === undefined) return { current };
  const previous = await parseKek(await env.CREDENTIAL_KEK_PREVIOUS.get());
  return previous.version === current.version ? { current } : { current, previous };
}

/** WS ticket 的 MAC key：由当前 token MAC 根（`TOKEN_MAC_ROOT`，SIG-82）经 HKDF 派生（SIGLA-1666），同样每次现读、不缓存。 */
export async function readWsTicketKey(env: Env): Promise<CryptoKey> {
  return deriveWsTicketKey(await env.TOKEN_MAC_ROOT.get());
}

/** 桌面节点接入码 / 节点引用 / 节点 ticket 的 MAC key：同一 token MAC 根按用途派生（SIGLA-2245），每次现读。 */
export async function readDesktopNodeKey(env: Env): Promise<CryptoKey> {
  return deriveDesktopNodeKey(await env.TOKEN_MAC_ROOT.get());
}

/**
 * 只用来验节点引用（`nodeRef`）的 key：当前根派生的在前，轮换窗口内旧根派生的在后。节点引用不过期，只认当前根会让换根后
 * 所有已配对的节点再也换不到 ticket（SIG-82）；接入码 / 节点 ticket 是短时凭据，换根只让在途的失效，仍只认当前根。
 */
export async function readDesktopNodeRefKeys(
  env: Env,
): Promise<readonly [CryptoKey, ...CryptoKey[]]> {
  const current = await readDesktopNodeKey(env);
  if (env.TOKEN_MAC_ROOT_PREVIOUS === undefined) return [current];
  return [current, await deriveDesktopNodeKey(await env.TOKEN_MAC_ROOT_PREVIOUS.get())];
}

/** provider 出站配置：只认部署期 vars 里的 baseURL 覆盖，fetch 用 Worker 全局。 */
export function providerTransport(env: Env): ProviderTransport {
  const baseURLs = {
    ...(env.ANTHROPIC_BASE_URL ? { anthropic: env.ANTHROPIC_BASE_URL } : {}),
    ...(env.OPENAI_BASE_URL ? { openai: env.OPENAI_BASE_URL } : {}),
    ...(env.DEEPSEEK_BASE_URL ? { deepseek: env.DEEPSEEK_BASE_URL } : {}),
    ...(env.OPENROUTER_BASE_URL ? { openrouter: env.OPENROUTER_BASE_URL } : {}),
    ...(env.KIMI_BASE_URL ? { kimi: env.KIMI_BASE_URL } : {}),
    ...(env.GLM_BASE_URL ? { glm: env.GLM_BASE_URL } : {}),
  };
  return { baseURLs };
}

/** 托管一家 provider 的出站：平台 key + 出站配置（`ModelAccessService` 的 `hosted.endpoint`）。 */
export interface HostedEndpoint {
  readonly apiKey: string;
  readonly transport: ProviderTransport;
}

/**
 * 托管模型的平台 key 与出站（ADR-0239 §2）：Secrets Store，每环境每家一把，每次模型调用现读、不缓存（同 KEK）。DeepSeek 直连（SIGLA-1944）+
 * OpenRouter（`no_training` 路由，ADR-0299 §5，SIGLA-2397）走 BYOK 同一份出站配置；OpenCode Go 走平台中转（`readHostedOpencodeGoRelay`）。
 * null = 这家在本部署不可用，解析时跳过该候选；其余路由到没有平台 key 的 provider = 配置错，直接抛（这轮模型调用失败）。
 */
export async function readHostedEndpoint(
  env: Env,
  provider: ModelProvider,
): Promise<HostedEndpoint | null> {
  switch (provider) {
    case "deepseek":
      return { apiKey: await env.HOSTED_DEEPSEEK_API_KEY.get(), transport: providerTransport(env) };
    case "openrouter":
      return {
        apiKey: await env.HOSTED_OPENROUTER_API_KEY.get(),
        transport: providerTransport(env),
      };
    case "opencode_go": {
      const relay = await readHostedOpencodeGoRelay(env);
      if (relay === null) return null;
      const transport = providerTransport(env);
      return {
        apiKey: relay.apiKey,
        transport: {
          ...transport,
          baseURLs: { ...transport.baseURLs, opencode_go: relay.baseURL },
        },
      };
    }
    default:
      throw new Error(`no hosted key for ${provider}`);
  }
}

/** 本 isolate 已告警过中转 token 读不到：状态从可用转为不可用时只告警一次，读到了再复位（每步 `resolve` 都会读）。 */
let relayKeyUnavailableWarned = false;

/**
 * 托管 OpenCode Go 的平台中转（ADR-0312 §7）：中转地址（`HOSTED_OPENCODE_GO_BASE_URL`）与中转的 `ocr_` token 成对产出——token 只发给
 * 中转，结构上不会落到官方地址（真 key 只在中转机）。中转是部署设施，只有托管路径读它；BYOK 的 Go 仍连目录里的官方地址。
 * Go 是首选不是唯一：没配中转地址（本地 / mainnet 未开）→ null，静默跳过；token 读不到 → 告警（一次）并 null，由 DeepSeek 直连接下。
 */
export async function readHostedOpencodeGoRelay(
  env: Env,
): Promise<{ readonly baseURL: string; readonly apiKey: string } | null> {
  const baseURL = env.HOSTED_OPENCODE_GO_BASE_URL;
  if (!baseURL) return null;
  try {
    const apiKey = await env.HOSTED_OPENCODE_GO_API_KEY.get();
    relayKeyUnavailableWarned = false;
    return { baseURL, apiKey };
  } catch {
    if (!relayKeyUnavailableWarned) {
      relayKeyUnavailableWarned = true;
      console.warn(JSON.stringify({ event: "hosted_relay_key_unavailable" }));
    }
    return null;
  }
}
