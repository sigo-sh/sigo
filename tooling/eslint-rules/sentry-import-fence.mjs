// sentry-import-fence.mjs — Sentry SDK 接线闸（ADR-0317 §3「接线闸」，SIG-55）。
//
// 白名单脱敏只在 `@sigla/observability` 一处实现，`buildSentryOptions` 把它接到 SDK 的出境钩子上。谁在别处直接
// `import * as Sentry from "@sentry/react"` 再 `Sentry.init(...)` / `Sentry.captureException(err, { extra })`，就绕开了
// 白名单——出境的是原始事件。本闸把「只经 observability 门碰 SDK」变成结构上不可复发。
//
// 只准两类位置 import `@sentry/*`（静态 / 类型 / 动态 / require / export-from 一律咬）：
//   - `packages/observability/**`：运行时门（`/browser`、`/cloudflare`、`/electron`、`/testing`）本身；
//   - 各壳唯一的初始化点 `apps/<壳>/src/platform/observability/sentry.ts`（ADR-0317 §3）。
// 罩面外（`apps/desktop/electron.vite.config.ts` 里的 `@sentry/vite-plugin` 这类构建配置）本闸不看：它们不进运行时、不发事件。
//
// 为什么是本地插件而不是 `no-restricted-imports`：同 no-direct-id-lib.mjs 顶注——flat config 同 rule key 后者整体替换前者，
// 本仓 `no-restricted-imports` 已被多块按路径覆写，罩全仓的新块必顶掉某份禁列；独立 ruleId 也让红绿环
// （scripts/sentry-import-fence-fixtures.mjs）能精确断言是这条规则咬的。
import path from "node:path";
import { fileURLToPath } from "node:url";

const toPosix = (p) => p.split(path.sep).join("/");

// 仓库根由本文件位置推出，不用 `context.cwd`（turbo 逐包跑 lint 时 cwd 是包目录）。
const REPO_ROOT = toPosix(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));

/** 壳内唯一初始化点：`apps/<壳>/src/platform/observability/sentry.ts`。 */
const SHELL_INIT_POINT = /^apps\/[^/]+\/src\/platform\/observability\/sentry\.ts$/;

function isAllowed(filename) {
  const rel = toPosix(path.relative(REPO_ROOT, filename));
  if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
  return rel.startsWith("packages/observability/") || SHELL_INIT_POINT.test(rel);
}

/** 模块说明符是不是 `@sentry/*`（含子路径）。 */
export function isSentryModule(source) {
  return typeof source === "string" && (source === "@sentry" || source.startsWith("@sentry/"));
}

function literalSource(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (
    node.type === "TemplateLiteral" &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    return node.quasis[0].value.cooked;
  }
  return null;
}

const sentryImportFence = {
  meta: {
    type: "problem",
    docs: {
      description:
        "禁在 packages/observability 与各壳 platform/observability/sentry.ts 之外 import @sentry/*（ADR-0317 §3）",
    },
    schema: [],
    messages: {
      directSentry:
        "禁直接 import `{{source}}`（ADR-0317 §3）：Sentry 只经 `@sigla/observability` 的门接线——脱敏白名单、" +
        "采集开关与采样都在 `buildSentryOptions` 里，绕开它出境的就是原始事件。浏览器壳用 `@sigla/observability/browser`" +
        "（`initSentry` / `reportBoundaryError` / `setSentryUser`），Worker 用 `@sigla/observability/cloudflare`" +
        "（`withObservability` / `reportError` / `withRpcSpan`），桌面 main 进程用 `@sigla/observability/electron`" +
        "（`initElectronMainSentry` / `reportMainError`）；初始化只写在本壳的 `src/platform/observability/sentry.ts`" +
        "（桌面 main 进程是 `apps/desktop/src/main/sentry.ts`）。",
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    if (isAllowed(filename)) return {};

    const check = (sourceNode) => {
      const source = literalSource(sourceNode);
      if (isSentryModule(source)) {
        context.report({ node: sourceNode, messageId: "directSentry", data: { source } });
      }
    };

    return {
      ImportDeclaration(node) {
        check(node.source);
      },
      ExportNamedDeclaration(node) {
        if (node.source) check(node.source);
      },
      ExportAllDeclaration(node) {
        check(node.source);
      },
      ImportExpression(node) {
        check(node.source);
      },
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments[0]
        ) {
          check(node.arguments[0]);
        }
      },
    };
  },
};

export const sentryImportFencePlugin = {
  rules: { "sentry-import-fence": sentryImportFence },
};
