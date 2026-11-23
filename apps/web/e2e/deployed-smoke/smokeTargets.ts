/**
 * 已部署冒烟的目标解析与 `/version` 判定——纯函数、无 Playwright 依赖，单测直接覆盖。
 *
 * 目标默认钉 testnet；`SIGLA_STAGING_URL` / `SIGLA_STAGING_API_URL` / `SIGLA_STAGING_BOT_URL`
 * 三个 env 分别覆盖 web / api / bot 根地址（release.yml 只传 web 与 `EXPECTED_RELEASE`）。
 */

export const DEFAULT_STAGING_WEB = "https://testnet.sigla.pro";
export const DEFAULT_STAGING_API = "https://api.testnet.sigla.pro";
export const DEFAULT_STAGING_BOT = "https://bot.testnet.sigla.pro";

/**
 * testnet 目标下页面绝不该打到的 Sigla mainnet 后端（`targets.api` / `targets.bot` 的 mainnet 对位）；
 * 打到即 `ENVIRONMENT_MISMATCH`。
 */
export const SIGLA_MAINNET_BACKEND_HOSTS: readonly string[] = ["api.sigla.pro", "bot.sigla.pro"];

export interface SmokeTargets {
  readonly web: string;
  readonly api: string;
  readonly bot: string;
  /** release.yml 传入的本次发布标识；未传时只断言 `/version` 的 `release` 字段存在。 */
  readonly expectedRelease: string | undefined;
}

export type SmokeEnv = Readonly<Record<string, string | undefined>>;

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

export function resolveSmokeTargets(env: SmokeEnv): SmokeTargets {
  return {
    web: nonEmpty(env["SIGLA_STAGING_URL"]) ?? DEFAULT_STAGING_WEB,
    api: nonEmpty(env["SIGLA_STAGING_API_URL"]) ?? DEFAULT_STAGING_API,
    bot: nonEmpty(env["SIGLA_STAGING_BOT_URL"]) ?? DEFAULT_STAGING_BOT,
    expectedRelease: nonEmpty(env["EXPECTED_RELEASE"]),
  };
}

export function versionUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/version`;
}

export type VersionProbe =
  /** `/version` 已按 ADR-0318 上线，回了本次 release。 */
  | { readonly status: "ready"; readonly release: string }
  /** 端点未上线或还是旧形状（SIGLA-1845 只回 sha）——跳过并记 `PENDING_VERSION_ENDPOINT`，不写假绿。 */
  | { readonly status: "pending"; readonly reason: string }
  /** 端点在线但响应非法——这是部署事故，必须红。 */
  | { readonly status: "invalid"; readonly reason: string };

/**
 * `/version` 应答分类。
 *
 * ADR-0318 的目标形状是 `{ ok: true, versionId, release }`；该实现票未落地前，现行端点
 * （SIGLA-1845）只回 `{ ok: true, sha }`。缺 `release` 归 `pending` 而不是失败，
 * 由 spec 打 `PENDING_VERSION_ENDPOINT` 标记并写进报告——**不能**当绿。
 */
export function readVersionProbe(httpStatus: number, body: unknown): VersionProbe {
  if (httpStatus === 404) return { status: "pending", reason: "端点未上线（HTTP 404）" };
  if (httpStatus !== 200) return { status: "invalid", reason: `HTTP ${httpStatus}` };

  const record =
    body !== null && typeof body === "object"
      ? (body as Readonly<Record<string, unknown>>)
      : undefined;
  if (record?.["ok"] !== true) return { status: "invalid", reason: "响应缺 ok: true" };

  const release = record["release"];
  if (typeof release !== "string" || release.length === 0) {
    return {
      status: "pending",
      reason: "响应无 release 字段（ADR-0318 的 /version 尚未上线，现行端点只回 sha）",
    };
  }
  return { status: "ready", release };
}
