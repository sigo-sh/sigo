/**
 * Sentry 上传凭证的单一来源（ADR-0317，SIG-57）：`shipBuild.mjs`（Xcode build phase 上传 source map / dSYM）与
 * `eas-update.mjs`（OTA 发布后上传 source map）共用。只返回值、绝不打印 token。
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Sentry 组织 slug（ADR-0317 §1 只有一个组织）；`SENTRY_ORG` 环境变量可覆盖。 */
export const SENTRY_ORG_DEFAULT = "sigla";
export const SENTRY_PROJECT = "sigla-mobile";

/**
 * Sentry auth token：环境变量优先，其次 `~/.sigla/sentry/auth-token`；都没有返回 undefined。
 * @param {NodeJS.ProcessEnv} baseEnv
 * @param {(path: string) => string} [read] 测试注入
 */
export function readSentryAuthToken(baseEnv, read = (path) => readFileSync(path, "utf8")) {
  const fromEnv = baseEnv.SENTRY_AUTH_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    return read(join(homedir(), ".sigla", "sentry", "auth-token")).trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * 上传所需的三项 env（token / org / project）。org 以 shell 里已有的 `SENTRY_ORG` 为准。
 * @param {NodeJS.ProcessEnv} baseEnv
 * @param {string} token
 */
export function sentryUploadEnv(baseEnv, token) {
  return {
    SENTRY_AUTH_TOKEN: token,
    SENTRY_ORG: baseEnv.SENTRY_ORG || SENTRY_ORG_DEFAULT,
    SENTRY_PROJECT,
  };
}
