/**
 * mobile 壳唯一的 Sentry 接线点（ADR-0317）。本壳其余文件不 import `@sentry/*`（ESLint `sentry-import-fence`）；
 * 脱敏、采集开关与采样都在 `@sigla/observability` 里定，这里只接壳的构建期常量与登录态。
 *
 * DSN 来自构建期公开变量 `EXPO_PUBLIC_SENTRY_DSN`（eas.json 的 preview / production 系 profile 钉死；缺失 = 不初始化，
 * 打一条 `telemetry_disabled`）。⚠️ 必须直接写字面量 `process.env.EXPO_PUBLIC_SENTRY_DSN`，别名在 release 包为 undefined。
 */
import { nativeApplicationVersion, nativeBuildVersion } from "expo-application";

import {
  bindSentryUser as bindUser,
  firstPartyTracePropagationTargets,
  sentryRelease,
  type SentryUserIdSource,
} from "@sigla/observability";
import {
  reportBoundaryError as captureBoundaryError,
  initSentry,
  setSentryUser,
  type ReactNativeSentryConfig,
} from "@sigla/observability/react-native";

import { platformRuntime } from "../../boot/platformRuntime";
import { siglaApiOrigin, siglaBotOrigin, siglaStrategyOrigin } from "../api/siglaOrigins";

/** release = `sigla-mobile@<版本>+<buildNumber>`；dev client / Expo Go 没有原生构建号时记 `local`。 */
export function mobileSentryIdentity(
  version: string | null,
  build: string | null,
): { readonly release: string; readonly dist: string | undefined } {
  return {
    release: sentryRelease("mobile", version ?? "0.0.0", build ?? "local"),
    dist: build ?? undefined,
  };
}

export interface MobileSentryOptions {
  readonly dsn: string | undefined;
  /** dev 构建（本地联调）标 `local` environment。 */
  readonly isDev: boolean;
  readonly transport?: ReactNativeSentryConfig["transport"];
  readonly enableNative?: boolean;
}

/** 初始化 RN SDK；返回是否已初始化。须在 `platformRuntime.network` 切到本包网络之后调用（origin 表按当前网络取）。 */
export function initMobileSentry(options: MobileSentryOptions): boolean {
  const network = platformRuntime.network.getCurrentNetwork();
  const identity = mobileSentryIdentity(nativeApplicationVersion, nativeBuildVersion);
  return initSentry({
    dsn: options.dsn || undefined,
    environment: options.isDev ? "local" : network,
    ...identity,
    // 当前网络自家 origin 的锚定前缀，排除匿名公开读端（规则在 `@sigla/observability`，ADR-0317 §4）
    tracePropagationTargets: firstPartyTracePropagationTargets([
      siglaApiOrigin(),
      siglaBotOrigin(),
      siglaStrategyOrigin(),
    ]),
    ...(options.transport && { transport: options.transport }),
    ...(options.enableNative !== undefined && { enableNative: options.enableNative }),
  });
}

/** 壳启动入口：读构建期 DSN 并初始化。 */
export function initMobileSentryFromEnv(): boolean {
  // expo 把 `ProcessEnv` 索引标成 `any`：先收成 unknown 再判型；字面量成员表达式须原样保留（Expo 只内联该形态）。
  const dsn: unknown = process.env.EXPO_PUBLIC_SENTRY_DSN;
  return initMobileSentry({ dsn: typeof dsn === "string" ? dsn : undefined, isDev: __DEV__ });
}

/** 三层 ErrorBoundary 的上报口。 */
export function reportMobileBoundaryError(error: unknown, scope: string): void {
  captureBoundaryError(error, scope);
}

/** 登录后 `setUser({ id: hashUserId(user_id) })`、登出清空（ADR-0317 §3）；返回退订函数。 */
export function bindSentryUser(session: SentryUserIdSource): () => void {
  return bindUser(session, setSentryUser);
}
