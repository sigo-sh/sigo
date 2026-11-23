/**
 * `@sigla/client-version` 的 `.` 门（ADR-0319 §6）：版本标识与 426 体、policy / 发布版本表与支持窗口校验、客户端传输注入——
 * 纯 TS，两壳 / desktop / Node 脚本共用。Worker 中间件在 `/hono`。
 */
export {
  CLIENT_APP_VERSION_HEADER,
  CLIENT_APP_VERSION_QUERY,
  CLIENT_VERSION_UNSUPPORTED,
  compareRelease,
  compareSemver,
  formatAppVersion,
  isSemver,
  isWebRelease,
  NATIVE_PLATFORMS,
  parseAppVersion,
  parseUnsupportedBody,
  WEB_DEV_RELEASE,
  type ClientAppVersion,
  type ClientPlatform,
  type ClientVersionUnsupported,
  type NativePlatform,
} from "./appVersion";
export {
  CLIENT_NETWORKS,
  isClientNetwork,
  parseClientVersionPolicy,
  type ClientNetwork,
  type ClientVersionPolicy,
  type PlatformFloors,
} from "./policy";
export {
  checkPolicyWindow,
  parseClientReleases,
  SUPPORT_WINDOW_DAYS,
  SUPPORT_WINDOW_RECENT_VERSIONS,
  supportWindowCeiling,
  type ClientRelease,
} from "./releases";
export {
  ClientVersionUnsupportedError,
  installClientVersionTransport,
  type ClientVersionTransportOptions,
  type ClientVersionTransportTarget,
} from "./transport";
export { createClientVersionStatus, type ClientVersionStatus } from "./status";
