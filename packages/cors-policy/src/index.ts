// @sigla/cors-policy —— 第一方 Worker（`apps/server` / `apps/bot`）共用的浏览器来源白名单（ADR-0222）。
//
// 🔒 CORS 只是浏览器沙箱放行，不是授权：两 Worker 鉴权都是 `Authorization: Bearer`，不用 cookie / credentials，
// 真防线是会话门。本包只回答「这个 Origin 在这个部署环境能不能拿到 ACAO」。
import { DESKTOP_APP_ORIGIN } from "@sigla/desktop-bridge";

/**
 * 部署环境（wrangler `vars.SIGLA_ENV`）。与 HL 网络是两根轴：staging 恰好连 testnet，但 CORS 只看部署环境。
 * - `local`：本机 `wrangler dev`
 * - `staging`：`develop` 晋升的 testnet 部署（*.testnet.sigla.pro）
 * - `production`：`main` 晋升的生产部署（*.sigla.pro）
 */
export type SiglaEnv = "local" | "staging" | "production";

const SIGLA_ENVS: ReadonlySet<string> = new Set<SiglaEnv>(["local", "staging", "production"]);

const WEB_ORIGINS: Readonly<Record<SiglaEnv, readonly string[]>> = {
  local: [],
  staging: ["https://testnet.sigla.pro"],
  production: ["https://sigla.pro"],
};

/**
 * 本机 dev origin：`http://localhost` / `http://127.0.0.1` + 任意端口（dev-slot 多槽位、desktop dev、预览端口都覆盖）。
 * 整串锚定匹配，不接受路径 / userinfo / 子域伪装（`http://localhost.evil.com`）。
 */
const LOOPBACK_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

/** 非 local / staging / production 一律 `undefined`：调用方据此 fail-closed（谁都拿不到 ACAO）。 */
export function parseSiglaEnv(value: unknown): SiglaEnv | undefined {
  return typeof value === "string" && SIGLA_ENVS.has(value) ? (value as SiglaEnv) : undefined;
}

/**
 * 该环境是否放行此 `Origin`。
 *
 * 🔒 `production` 永不放行 loopback：生产只认 sigla.pro 与桌面壳。`local` / `staging` 放行 loopback，
 * 让本地 web 直接把 staging 当后端（ADR-0222）；代价只落在 testnet 资金，且 localhost 页拿 token 仍要用户在该
 * origin 上自己签 SIWE。
 */
export function isAllowedOrigin(env: SiglaEnv | undefined, origin: string): boolean {
  if (env === undefined) return false;
  if (origin === DESKTOP_APP_ORIGIN || WEB_ORIGINS[env].includes(origin)) return true;
  return env !== "production" && LOOPBACK_ORIGIN.test(origin);
}

/**
 * 客户端 Sentry SDK 给自家 Worker 请求加的 trace 头（ADR-0317 §4）：三个 Worker 的 CORS `allowHeaders` 都必须放行，
 * 否则带头请求的预检被拒、请求整条失败。头名改了只改这一处。
 */
export const TRACE_PROPAGATION_HEADERS: readonly string[] = ["sentry-trace", "baggage"];
