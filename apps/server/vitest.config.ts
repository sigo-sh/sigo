// 🔴 `devDependencies` 里的 `@vitest/expect: ^4.1.9` 是**解析钉**，别当无用依赖删掉（apps/bot / apps/strategy 同理）。
// 源码一行都没 import 它，作用是把 hoisted 根 `node_modules/@vitest/expect` 钉在 4.1.9。
//
// 根因：本仓 `node-linker=hoisted`，而 `storybook@10.5.5` 传递依赖 `@vitest/expect@3.2.4`——它一旦赢下 hoist 根位，
// workers 池就整体起不来：workerd 侧的模块注册表是平的，看不见 `node_modules/vitest/node_modules/*` 里那份 4.1.9，
// 于是 3.2.4 的 `import { assertTypes } from "@vitest/utils"` 撞上 4.x 的根导出（`assertTypes` 已搬去
// `@vitest/utils/helpers`）⇒ 两个 `*.integration.test.ts` 报 `Failed to start cloudflare-pool worker` +
// `does not provide an export named 'assertTypes'`。声明成本单元的直接依赖后，工作区直接依赖赢 hoist 根位，
// storybook 那份退回自己的嵌套目录。
//
// 症状识别：只有 workers 池的 integration 文件炸、node 池全绿（`15 passed / 2 errors` 那个形状），且报错落在
// `miniflare/.../proxy.worker.ts`。先看根 `@vitest/expect` 的版本，不要去翻自家 wrangler 配置。
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const notificationMigrations = await readD1Migrations("./migrations");
const userMigrations = await readD1Migrations("./migrations/users");
const socialMigrations = await readD1Migrations("./migrations/social");
const billingMigrations = await readD1Migrations("./migrations/billing");

/**
 * `SENTRY_REGRESSION=1`（SIG-56）：给 Worker 与 DO 配一个假 DSN（ingest 主机经 outboundService 落空，不出网），按「DO 已经 Sentry 包裹」
 * 把集成测再跑一遍做回归。平时不开：接线测试要求文件里第一次初始化的 Sentry client 是它的记录 transport。
 */
const sentryRegressionBindings =
  process.env["SENTRY_REGRESSION"] === "1"
    ? { SENTRY_DSN: "https://publickey@o0.ingest.sentry.io/1" }
    : {};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          environment: "node",
          // Node ≥25 默认开 webstorage：经 @sigla/shared-kernel 探测 `globalThis.localStorage` 会打
          // ExperimentalWarning 且值仍为 undefined。关掉内建全局，对齐 workerd 无 Storage 的运行时。
          execArgv: ["--no-experimental-webstorage"],
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.integration.test.ts"],
        },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.local.jsonc" },
            miniflare: {
              bindings: {
                // 最低客户端版本闸（ADR-0319 §6）：wrangler.local.jsonc 开着，集成用例不逐个带版本头；闸与本 Worker 的挂载另有专测。
                CLIENT_VERSION_NETWORK: "off",
                ...sentryRegressionBindings,
                NOTIFICATION_TEST_MIGRATIONS: notificationMigrations,
                USER_TEST_MIGRATIONS: userMigrations,
                SOCIAL_TEST_MIGRATIONS: socialMigrations,
                BILLING_TEST_MIGRATIONS: billingMigrations,
              },
              // apps/bot 的 `SessionRevokeRpc` 替身（SIGLA-1906）：wrangler.local.jsonc 的 BOT_SESSIONS binding 指向它。
              workers: [
                {
                  name: "sigla-local-bot",
                  modules: true,
                  scriptPath: "./tests/fakeBot.js",
                  compatibilityDate: "2026-07-20",
                },
              ],
            },
          }),
        ],
        test: {
          name: "integration",
          include: ["src/**/*.integration.test.ts"],
          // 超时只当挂死探测，不当性能断言（SIGLA-2321）：缺省 5 s / 10 s 在本机或 CI 高负载下被 CPU 摊薄打穿
          //（实测 load ≈ 650 / 12 核时，热跑 1–2 s 的用例要 5–7 s）。用例里的等待一律按条件轮询（SETTLE_WAIT）。
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
