/**
 * OTA（`eas update`）的 Sentry 接线（纯函数，供单测；SIG-45 review #4）。
 *
 * DSN 只钉在 eas.json 的 build profile env 里；`eas update --environment` 内联 `EXPO_PUBLIC_*` 时取的是 EAS 服务端
 * environment 与本进程 env，**不读** build profile。不显式注入，OTA 包里 `EXPO_PUBLIC_SENTRY_DSN` 为 undefined，
 * 上报静默失效。故按 channel 找到同名 build profile，把它的 DSN 注入 `eas update` 子进程 env。
 * mainnet（profile 的 `EXPO_PUBLIC_HL_NETWORK`）缺 DSN 或 token 直接失败（fail-closed，与 `ship:build` 同一把闸）。
 */
import { mainnetSentryBuildProblems } from "@sigla/observability/build";

import { resolveBuildEnv } from "./easJson.mjs";
import { sentryUploadEnv } from "./sentryEnv.mjs";

/**
 * @param {{ easJson: any, channel: string, baseEnv: NodeJS.ProcessEnv, sentryAuthToken?: string }} input
 * @returns {{ network: string | undefined, env: Record<string, string>, problems: string[] }}
 */
export function otaSentryEnv({ easJson, channel, baseEnv, sentryAuthToken }) {
  // channel 与 build profile 同名（eas.json：development / preview / production / production-testnet）
  const profileEnv = resolveBuildEnv(easJson, channel);
  const network = profileEnv.EXPO_PUBLIC_HL_NETWORK;
  const dsn = profileEnv.EXPO_PUBLIC_SENTRY_DSN?.trim() || undefined;
  const problems = mainnetSentryBuildProblems({
    target: "mobile",
    network,
    dsn,
    authToken: sentryAuthToken,
    org: sentryUploadEnv(baseEnv, sentryAuthToken ?? "").SENTRY_ORG,
    allowUploadFailure: profileEnv.SENTRY_ALLOW_FAILURE === "true",
  });
  return { network, env: dsn ? { EXPO_PUBLIC_SENTRY_DSN: dsn } : {}, problems };
}
