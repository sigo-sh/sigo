// 构建时 env（grill Q5：弃 window.ENV 运行时注入，改 import.meta.env.VITE_*，per-env build）。
// import.meta.env.VITE_* 由 vite.config 的 define 注入，**SSR-safe**（不触碰 window，
// 可在 Start prerender 的服务端模块加载期求值）。

// 仅类型引用，运行时擦除
import type { __startPerfMonitor } from "@/platform/observability/perfMonitor";

// 扩展 Window 接口（运行时 client 全局，仍由部分代码读写）
declare global {
  interface Window {
    ENV?: {
      ENV?: string;
      SYSTEM_NAME?: string;
      HTTP_HEADERS?: string;
      [key: string]: unknown;
    };
    __startPerfMonitor?: typeof __startPerfMonitor;
    __perfMonitorRunning?: boolean;
    __perfData?: unknown;
    __perfMonitorInterval?: ReturnType<typeof setInterval>;
    __FUTURES_METADATA__?: unknown;
  }
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const requiredStr = (name: string, v: unknown): string => {
  // define 漏注入 = 构建配置坏了；静默回落会把链接拼成 `undefined/join/…`，故响亮失败。
  if (typeof v !== "string" || !v)
    throw new Error(`${name} not injected: check vite.config define`);
  return v;
};
const truthy = (v: unknown): boolean => v === true || v === "true";

/** 当前部署环境标识（如 "dev" / "mainnet"），来自 .env 的 ENV。 */
export const currentENV: string | undefined = str(import.meta.env["VITE_ENV"]);

/** isDev */
export const isDev: boolean = currentENV === "dev";

/** 当前构建目标是不是桌面壳（ADR-0210）：只用于「只在桌面壳出现」的设置行，别当运行时探测。 */
export const isDesktopShell: boolean = import.meta.env["VITE_SIGLA_SHELL"] === "desktop";

/** appNetwork — 构建时锁定的目标网络（mainnet/testnet），来自 .env 的 NETWORK。 */
export const appNetwork: "mainnet" | "testnet" =
  import.meta.env["VITE_NETWORK"] === "mainnet" ? "mainnet" : "testnet";

/**
 * apiBaseUrl — 第一方 API 面（`/api/*`）的 origin（ADR-0083 D8）。
 * 生产构建来自 `SIGLA_PUBLIC_API_BASE_URL`（Workers Build variables 显式给，缺即构建失败）；
 * 非生产构建由 `SIGLA_DEV_BACKEND=remote|local` 与 Bot origin 成对决定（vite.config，SIGLA-1843）。
 */
export const apiBaseUrl: string | undefined = str(
  import.meta.env["VITE_SIGLA_PUBLIC_API_BASE_URL"],
);

/**
 * botBaseUrl — dev 构建的 `apps/bot` origin，与 apiBaseUrl 同由 `SIGLA_DEV_BACKEND` 成对注入（SIGLA-1843）。
 * 生产包里该值恒 undefined——bot origin 由网络决定（`platform/bot/webBotRuntime`）。
 */
export const botBaseUrl: string | undefined = import.meta.env.DEV
  ? str(import.meta.env["VITE_DEV_BOT_ORIGIN"])
  : undefined;

/**
 * strategyBaseUrl — dev 构建的 `apps/strategy` origin，与 API / Bot 同由 `SIGLA_DEV_BACKEND` 成组注入（SIGLA-1978）。
 * 生产包里该值恒 undefined——strategy origin 由网络决定（`platform/strategy/webStrategyRuntime`）。
 */
export const strategyBaseUrl: string | undefined = import.meta.env.DEV
  ? str(import.meta.env["VITE_DEV_STRATEGY_ORIGIN"])
  : undefined;

/**
 * executionBaseUrl — dev 构建的 `apps/execution` origin，与 API / Bot / strategy 同由 `SIGLA_DEV_BACKEND` 成组注入（SIG-89）。
 * 生产包里该值恒 undefined——execution origin 由网络决定（`platform/bot/webBotRuntime`）。
 */
export const executionBaseUrl: string | undefined = import.meta.env.DEV
  ? str(import.meta.env["VITE_DEV_EXECUTION_ORIGIN"])
  : undefined;

/**
 * publicWebOrigin — 发给别人的链接（推荐码 / 业绩分享等）的站点 origin，来自构建期 `SIGLA_PUBLIC_WEB_ORIGIN`（ADR-0210 §5）。
 * **不用 `location.origin`**：桌面壳下那是 `app://sigla`，分享出去打不开。vite.config 恒注入（不配即按 NETWORK 取官方站点）。
 */
export const publicWebOrigin: string = requiredStr(
  "VITE_SIGLA_PUBLIC_WEB_ORIGIN",
  import.meta.env["VITE_SIGLA_PUBLIC_WEB_ORIGIN"],
);

/** Sentry DSN，来自构建期公开变量 `SIGLA_PUBLIC_SENTRY_DSN`（ADR-0317 §2）：web 构建是 `sigla-web` 项目的，`build:desktop` 是 `sigla-desktop` 的（SIG-58）；缺失 = 不初始化。 */
export const sentryDsn: string | undefined = str(import.meta.env["VITE_SIGLA_PUBLIC_SENTRY_DSN"]);

/**
 * 构建期 `SIGLA_PUBLIC_SENTRY_PROBE=1`：初始化后抛一个未捕获的探针错误，验证上报链路与 source map 还原（SIG-58）。
 * 只给本地桌面验证包用（package-desktop），只认桌面构建目标：web 站点构建即使误设也不生效。
 */
export const sentryProbe: boolean =
  import.meta.env["VITE_SIGLA_SHELL"] === "desktop" &&
  import.meta.env["VITE_SIGLA_PUBLIC_SENTRY_PROBE"] === "1";

/** Sentry release（vite.config 按 `sigla-web@<版本>+<构建>` 恒注入，source map 上传用同一个名字）。 */
export const sentryRelease: string | undefined = str(import.meta.env["VITE_SIGLA_SENTRY_RELEASE"]);

/** 发布序号（发布管线构建注入，ADR-0319 §6 的 `web/<release>`）；本地 / CI 校验构建 / 桌面渲染层 = undefined。 */
// 非发布构建注入的是空串：空串也算没有（否则会报 `web/`，被闸当成形状不对拒掉）。
export const webRelease: string | undefined =
  str(import.meta.env["VITE_SIGLA_WEB_RELEASE"]) || undefined;

export const isTestnet: boolean = appNetwork === "testnet";
export const isMainnet: boolean = appNetwork === "mainnet";

/** isMainV2 — 合约V2主网环境（当前强制开启供接口使用） */
export const isMainV2: boolean = true;

export const isMainNetV2: boolean = truthy(import.meta.env["VITE_V2"]);

/** DISABLE_V2 — 隐藏 V2 功能开关 */
export const DISABLE_V2: boolean = truthy(import.meta.env["VITE_DISABLE_V2"]);
