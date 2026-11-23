/**
 * `@sigla/observability/build`：mainnet 构建的 Sentry fail-closed 闸（ADR-0317 Consequences，SIG-60）。
 *
 * testnet / 本地构建缺 DSN 或 token 只是没有遥测；mainnet 构建缺任一项就直接失败，免得发出一个崩了也看不见、栈还原不了的包。
 * 纯函数、零依赖、纯 JS（`.mjs`）：vite / electron-vite 配置与纯 node 出包脚本（`shipBuild.mjs`、`build-desktop.mjs`）都能直接 import。
 */

/** @typedef {"web" | "desktop-renderer" | "desktop-main" | "mobile"} SentryBuildTarget */

/**
 * @param {{
 *   target: SentryBuildTarget,
 *   network: string | undefined,
 *   dsn: string | undefined,
 *   authToken: string | undefined,
 *   org: string | undefined,
 *   probe?: boolean,
 *   allowUploadFailure?: boolean,
 * }} input
 * @returns {string[]} 不满足的条款（空 = 放行）。非 mainnet 恒为空。
 */
export function mainnetSentryBuildProblems(input) {
  if (input.network !== "mainnet") return [];
  const problems = [];
  if (!input.dsn?.trim()) {
    problems.push(
      input.target === "mobile"
        ? "缺 DSN：eas.json production profile 的 EXPO_PUBLIC_SENTRY_DSN 为空"
        : "缺 DSN：SIGLA_PUBLIC_SENTRY_DSN 未设",
    );
  }
  if (!input.authToken?.trim()) {
    problems.push("缺 SENTRY_AUTH_TOKEN：source map 传不上去，线上栈无法还原");
  }
  if (!input.org?.trim()) problems.push("缺 SENTRY_ORG");
  if (input.probe) {
    problems.push("SIGLA_PUBLIC_SENTRY_PROBE=1 只用于本地验证包，mainnet 发版不许带");
  }
  if (input.allowUploadFailure) {
    problems.push("SENTRY_ALLOW_FAILURE=true：上传失败会被吞掉，mainnet profile 不许开");
  }
  return problems;
}

/**
 * 有问题就抛（构建以非零退出）。
 * @param {Parameters<typeof mainnetSentryBuildProblems>[0]} input
 */
export function assertMainnetSentryBuild(input) {
  const problems = mainnetSentryBuildProblems(input);
  if (problems.length === 0) return;
  throw new Error(
    `[sentry] mainnet 构建（${input.target}）fail-closed（ADR-0317，SIG-60）：\n  - ${problems.join("\n  - ")}`,
  );
}
