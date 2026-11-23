import {
  connectorLogLine,
  resolveTelegramApiBase,
  TELEGRAM_BOT_USERNAME_PATTERN,
  type TelegramBotConfig,
} from "@sigla/connectors/server";

import type { Env } from "../bindings";

/**
 * 本环境的 Telegram 平台 bot（SIGLA-2400，ADR-0291 §3.5）：token 是 Worker secret `TELEGRAM_BOT_TOKEN`，用户名是 var
 * `TELEGRAM_BOT_USERNAME`（两环境各一个 bot，SIGLA-2382：`sigla_testnet_bot` / `sigla_pro_bot`），缺任一 = Telegram connector 在本环境
 * 不可用。API 覆盖 `TELEGRAM_API_BASE_URL` 只认 `SIGLA_ENV = local` 下的裸回环（本地替身），部署环境带了即按未配置处理（记一条日志），
 * 不会改打别的主机。每次现读、不缓存。
 */
export function readTelegramBotConfig(env: Env): TelegramBotConfig | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  const username = env.TELEGRAM_BOT_USERNAME?.trim() ?? "";
  if (token === "" || !TELEGRAM_BOT_USERNAME_PATTERN.test(username)) return null;
  try {
    const resolved = resolveTelegramApiBase({
      siglaEnv: env.SIGLA_ENV,
      overrideBaseUrl: env.TELEGRAM_API_BASE_URL,
    });
    return {
      username,
      token,
      apiBaseUrl: resolved.apiBaseUrl,
      ...(resolved.devLoopbackOrigin === undefined
        ? {}
        : { devLoopbackOrigin: resolved.devLoopbackOrigin }),
    };
  } catch {
    console.error(connectorLogLine("telegram_config_invalid", { connector: "telegram" }));
    return null;
  }
}

/** webhook 的 secret token（Worker secret `TELEGRAM_WEBHOOK_SECRET`，`setWebhook` 时作 `secret_token`）；没配 → null（webhook 一律拒）。 */
export function readTelegramWebhookSecret(env: Env): string | null {
  const secret = env.TELEGRAM_WEBHOOK_SECRET ?? "";
  return /^[A-Za-z0-9_-]{1,256}$/.test(secret) ? secret : null;
}
