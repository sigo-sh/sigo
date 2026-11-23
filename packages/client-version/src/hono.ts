import type { Context, MiddlewareHandler } from "hono";

import policyFile from "../policy.json";
import {
  CLIENT_APP_VERSION_HEADER,
  CLIENT_APP_VERSION_QUERY,
  CLIENT_VERSION_UNSUPPORTED,
  compareRelease,
  compareSemver,
  parseAppVersion,
  WEB_DEV_RELEASE,
  type ClientAppVersion,
  type ClientVersionUnsupported,
} from "./appVersion";
import { isClientNetwork, parseClientVersionPolicy, type ClientVersionPolicy } from "./policy";

/**
 * 最低客户端版本闸的 Hono 中间件（ADR-0319 §6，落地修订 ADR-0357）：server / bot / strategy 统一挂在 CORS 之后、业务路由之前。
 *
 * - 版本取请求头 `X-Sigla-App-Version`，没有再取查询参数 `sigla_app`（WS 握手）。
 * - mobile / desktop：低于 `policy.json` 该网该平台的线 → 426；web：低于「上一次发布的序号」→ 426（当前与上一版可用；
 *   发布管线给 Worker 注入 `SIGLA_RELEASE` 与 `SIGLA_PREV_RELEASE`，序号是 GitHub run id，不连续，故不能用 `release - 1`）。
 *   `web/dev`（非发布构建）、Worker 没有上一次发布序号（首发 / 本地）、或上一次序号不小于本次时 web 不设线。
 * - 不带头 / 形状不对 → 426（`platform` / `minVersion` 为 null）；只有豁免表里的路径放行。
 * - Worker 的 `CLIENT_VERSION_NETWORK`（`testnet` | `mainnet`）选 policy 那一行；缺省或 `off` = 闸不启用——只给单测：裸 bindings
 *   缺省，workers 池的集成测试在 vitest 配置里显式写 `off`（闸本身与各 Worker 的挂载各有专测）。三个 Worker 的 wrangler
 *   配置各环境都配了真网络。
 */

/** 只给测试的关闭值。 */
export const GATE_OFF = "off";

export interface ClientVersionGateBindings {
  readonly CLIENT_VERSION_NETWORK?: string;
  readonly SIGLA_RELEASE?: string;
  readonly SIGLA_PREV_RELEASE?: string;
}

/**
 * 豁免项：`path` 精确命中，或以 `/` 结尾时按前缀命中（`/v1/connect/` 放行其下全部）；星号匹配恰好一段（如 `/groups/<星号>/media/`）。`reason` 必填，说明它为什么
 * 不是「带版本的第一方客户端」——只许 `/version`、非浏览器的第三方回调、浏览器原生请求（顶层跳转 / CSP 上报）、内部运维入口、
 * 边缘共享缓存的匿名公开读端。
 */
export interface ClientVersionExemption {
  readonly path: string;
  readonly reason: string;
}

export interface ClientVersionGateOptions {
  readonly exempt: readonly ClientVersionExemption[];
  /** 测试注入；缺省 = 打进包的 `policy.json`。 */
  readonly policy?: ClientVersionPolicy;
}

/** Worker 的 CORS 门要放行的版本头名（Worker 只经本门取，不碰 `.` 门）。 */
export { CLIENT_APP_VERSION_HEADER };

let bundledPolicy: ClientVersionPolicy | null = null;

/** 首个请求时才解析（不在模块顶层做事，见启动 CPU 预算闸）。 */
function defaultPolicy(): ClientVersionPolicy {
  bundledPolicy ??= parseClientVersionPolicy(policyFile);
  return bundledPolicy;
}

function matchesRule(path: string, rule: string): boolean {
  if (!rule.includes("*")) return rule.endsWith("/") ? path.startsWith(rule) : path === rule;
  const pattern = rule
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join("[^/]+");
  return new RegExp(`^${pattern}${rule.endsWith("/") ? "" : "$"}`).test(path);
}

export function isExemptPath(path: string, exempt: readonly ClientVersionExemption[]): boolean {
  return exempt.some((rule) => matchesRule(path, rule.path));
}

const RELEASE_RE = /^[1-9]\d{0,19}$/;

/**
 * web 线只认「上一次成功发布的序号」。没有它（首发 / 管线没取到）不设线：不能拿本次序号兜底——Worker 先于 web 上线，
 * 兜底会把仍在线的上一版 web 全锁（ADR-0364，SIG-46 review Y5）。prev 不小于本次序号（旧 release 后到）同样不设线（R1 兜底）。
 */
function webFloor(env: ClientVersionGateBindings): string | null {
  const prev = env.SIGLA_PREV_RELEASE;
  if (prev === undefined || !RELEASE_RE.test(prev)) return null;
  const current = env.SIGLA_RELEASE;
  if (current !== undefined && RELEASE_RE.test(current) && compareRelease(prev, current) >= 0)
    return null;
  return prev;
}

/** 该版本的线；`null` = 放行。 */
export function minVersionFor(
  version: ClientAppVersion,
  policy: ClientVersionPolicy,
  env: ClientVersionGateBindings & { readonly CLIENT_VERSION_NETWORK: "mainnet" | "testnet" },
): string | null {
  if (version.platform === "web") {
    const floor = webFloor(env);
    if (floor === null || version.version === WEB_DEV_RELEASE) return null;
    return compareRelease(version.version, floor) < 0 ? floor : null;
  }
  const floor = policy[env.CLIENT_VERSION_NETWORK][version.platform];
  return compareSemver(version.version, floor) < 0 ? floor : null;
}

function unsupported(c: Context, body: ClientVersionUnsupported): Response {
  c.header("Cache-Control", "no-store");
  return c.json(body, 426);
}

export function clientVersionGate(options: ClientVersionGateOptions): MiddlewareHandler {
  return async (c, next) => {
    const env = (c.env ?? {}) as ClientVersionGateBindings;
    const network = env.CLIENT_VERSION_NETWORK;
    if (
      network === undefined ||
      network === GATE_OFF ||
      c.req.method === "OPTIONS" ||
      isExemptPath(c.req.path, options.exempt)
    )
      return next();
    if (!isClientNetwork(network))
      throw new Error(`CLIENT_VERSION_NETWORK 须是 testnet / mainnet，收到 ${network}`);
    const version = parseAppVersion(
      c.req.header(CLIENT_APP_VERSION_HEADER) ?? c.req.query(CLIENT_APP_VERSION_QUERY),
    );
    if (version === null)
      return unsupported(c, {
        error: CLIENT_VERSION_UNSUPPORTED,
        platform: null,
        minVersion: null,
      });
    const minVersion = minVersionFor(version, options.policy ?? defaultPolicy(), {
      ...env,
      CLIENT_VERSION_NETWORK: network,
    });
    if (minVersion !== null)
      return unsupported(c, {
        error: CLIENT_VERSION_UNSUPPORTED,
        platform: version.platform,
        minVersion,
      });
    return next();
  };
}
