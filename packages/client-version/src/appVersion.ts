/**
 * 客户端版本标识（ADR-0319 §6）：请求头 `X-Sigla-App-Version: <platform>/<version>`；WS 握手（浏览器设不了头）用查询参数
 * `sigla_app=<同值>`。mobile / desktop 的 `version` = 原生 App 版本（semver `x.y.z`），web = 发布管线的发布序号 `release`
 *（GitHub run id，单调递增的十进制整数）；本地 / 非发布构建的 web 没有序号，报 `web/dev`，不受下限约束。
 */

export const CLIENT_APP_VERSION_HEADER = "X-Sigla-App-Version";
export const CLIENT_APP_VERSION_QUERY = "sigla_app";

/** 426 体的错误码；与 WS 升级语义的 `UPGRADE_REQUIRED` 区分。 */
export const CLIENT_VERSION_UNSUPPORTED = "CLIENT_VERSION_UNSUPPORTED";

export type ClientPlatform = "web" | "ios" | "android" | "desktop";
/** 走商店 / 安装包发版、下限记在 `policy.json` 的平台。 */
export type NativePlatform = Exclude<ClientPlatform, "web">;

export const NATIVE_PLATFORMS: readonly NativePlatform[] = ["ios", "android", "desktop"];

/** 非发布构建的 web（本地 dev / CI 校验构建）。 */
export const WEB_DEV_RELEASE = "dev";

export interface ClientAppVersion {
  readonly platform: ClientPlatform;
  readonly version: string;
}

const SEMVER_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,9})$/;
const RELEASE_RE = /^[1-9]\d{0,19}$/;
const MAX_RAW_LENGTH = 64;

export function isSemver(value: string): boolean {
  return SEMVER_RE.test(value);
}

export function isWebRelease(value: string): boolean {
  return value === WEB_DEV_RELEASE || RELEASE_RE.test(value);
}

/** 三段数字逐段比较（调用方先 `isSemver` 过）。 */
export function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const diff = (pa[index] ?? 0) - (pb[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 发布序号比较：无前导零的十进制整数，可能超出 2^53，按「位数 → 字典序」比。 */
export function compareRelease(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 解析头 / 查询参数值；任何不合形状的输入（含缺省）= `null`。 */
export function parseAppVersion(raw: string | null | undefined): ClientAppVersion | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_RAW_LENGTH) return null;
  const slash = raw.indexOf("/");
  if (slash <= 0) return null;
  const platform = raw.slice(0, slash);
  const version = raw.slice(slash + 1);
  if (platform === "web") return isWebRelease(version) ? { platform, version } : null;
  if (platform === "ios" || platform === "android" || platform === "desktop")
    return isSemver(version) ? { platform, version } : null;
  return null;
}

export function formatAppVersion(version: ClientAppVersion): string {
  return `${version.platform}/${version.version}`;
}

/** 426 体（`{ error, platform, minVersion }`）；不带头时 `platform` / `minVersion` 为 null。 */
export interface ClientVersionUnsupported {
  readonly error: typeof CLIENT_VERSION_UNSUPPORTED;
  readonly platform: ClientPlatform | null;
  readonly minVersion: string | null;
}

/** 客户端识别 426 体：只认本错误码（同为 426 的 `UPGRADE_REQUIRED` 不算）。 */
export function parseUnsupportedBody(body: unknown): ClientVersionUnsupported | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  if (record["error"] !== CLIENT_VERSION_UNSUPPORTED) return null;
  const platform = record["platform"];
  const minVersion = record["minVersion"];
  return {
    error: CLIENT_VERSION_UNSUPPORTED,
    platform:
      platform === "web" || platform === "ios" || platform === "android" || platform === "desktop"
        ? platform
        : null,
    minVersion: typeof minVersion === "string" ? minVersion : null,
  };
}
