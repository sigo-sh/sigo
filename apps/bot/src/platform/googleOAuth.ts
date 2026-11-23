import {
  deriveConnectStateKey,
  resolveGoogleEndpoints,
  type GoogleOAuthClientConfig,
} from "@sigla/connectors/server";

import type { Env } from "../bindings";

/**
 * Google OAuth app 配置（SIGLA-2391，ADR-0289 §10：testnet / mainnet 各一套）：client id 是部署期 var `GOOGLE_OAUTH_CLIENT_ID`，
 * client secret 是 Worker secret `GOOGLE_OAUTH_CLIENT_SECRET`；缺任一 → null，Google connector 在本环境不可用（Add 段不显示、
 * authorize 回 404、已有连接的 tool 回 `connector_unavailable`）。每次现读、不缓存。
 *
 * 端点覆盖 `GOOGLE_OAUTH_BASE_URL` 只认 `SIGLA_ENV = local` 下的本机回环（本地替身 `scripts/fake-google.mjs`）；部署环境带了覆盖即
 * 视为配置错（记一条日志、按未配置处理），不会改打非 Google 的主机。
 */
export function readGoogleOAuthConfig(env: Env): GoogleOAuthClientConfig | null {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID.trim();
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() ?? "";
  if (clientId === "" || clientSecret === "") return null;
  let resolved: ReturnType<typeof resolveGoogleEndpoints>;
  try {
    resolved = resolveGoogleEndpoints({
      siglaEnv: env.SIGLA_ENV,
      overrideBaseUrl: env.GOOGLE_OAUTH_BASE_URL,
    });
  } catch {
    console.error(JSON.stringify({ event: "google_oauth_config_invalid" }));
    return null;
  }
  // Google Picker 的浏览器配置（SIGLA-2401）：API key 是按 referrer 限定的浏览器 key（不是 secret，部署期 var），项目号给 `setAppId`。
  // 缺任一 → Drive 在本环境不可用（Calendar 不受影响）。
  const pickerApiKey = env.GOOGLE_PICKER_API_KEY.trim();
  const pickerAppId = env.GOOGLE_CLOUD_PROJECT_NUMBER.trim();
  return {
    clientId,
    clientSecret,
    endpoints: resolved.endpoints,
    ...(pickerApiKey === "" || !/^[0-9]{1,20}$/.test(pickerAppId)
      ? {}
      : { picker: { apiKey: pickerApiKey, appId: pickerAppId } }),
    ...(resolved.devLoopbackOrigin === undefined
      ? {}
      : { devLoopbackOrigin: resolved.devLoopbackOrigin }),
  };
}

/**
 * 加密 `state` 的 key：由 token MAC 根（`TOKEN_MAC_ROOT`，SIG-82）派生，当前根派生的在前，轮换窗口内旧根派生的在后（只用来解）。
 * 每次现读。
 */
export async function readConnectStateKeys(env: Env): Promise<CryptoKey[]> {
  const current = await deriveConnectStateKey(await env.TOKEN_MAC_ROOT.get());
  if (env.TOKEN_MAC_ROOT_PREVIOUS === undefined) return [current];
  return [current, await deriveConnectStateKey(await env.TOKEN_MAC_ROOT_PREVIOUS.get())];
}
