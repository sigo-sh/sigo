import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

import { FAKE_EXA_KEY, FAKE_TAVILY_KEY, handleFakeWebSearchRequest } from "@sigla/bot/testing";
import {
  FAKE_GOOGLE_CLIENT_ID,
  FAKE_GOOGLE_CLIENT_SECRET,
  FAKE_TELEGRAM_BOT_TOKEN,
  FAKE_TELEGRAM_WEBHOOK_SECRET,
  handleFakeCustomMcpRequest,
  handleFakeGoogleRequest,
  handleFakeNotionRequest,
  handleFakeTelegramRequest,
} from "@sigla/connectors/testing";
import { handleFakeComputerRequest } from "@sigla/execution-target/testing";
import {
  FAKE_HOSTED_OPENCODE_GO_BASE_URL,
  handleFakeProviderRequest,
} from "@sigla/model-access/testing";
import { FAKE_ROUTINE_WEBHOOK_MAC_KEYS, FAKE_WEBHOOK_PUBLIC_ORIGIN } from "@sigla/routines/testing";
import { handleFakeHyperliquidRequest } from "@sigla/trade-execution/testing";

/**
 * Worker / DO 的全部出站 fetch 都落到这里（miniflare `outboundService`）：HL mainnet `/info` 回预录响应
 *（SIGLA-1657），Exa / Tavily 回检索替身（SIGLA-1659），Google 授权服务器与 Calendar API 回替身（SIGLA-2391），四家 provider 的替身按 Host 应答，别的主机一律 599——
 * 测试里不打真网（SIGLA-1655）。
 * service binding（SERVER / STRATEGY）不经过这里。
 */
async function fakeOutbound(request: Request): Promise<Response> {
  return (
    (await handleFakeHyperliquidRequest(request)) ??
    (await handleFakeWebSearchRequest(request)) ??
    (await handleFakeGoogleRequest(request)) ??
    (await handleFakeNotionRequest(request)) ??
    (await handleFakeCustomMcpRequest(request)) ??
    (await handleFakeTelegramRequest(request)) ??
    handleFakeProviderRequest(request)
  );
}

const BOT_ROOT = path.dirname(fileURLToPath(import.meta.url));

/**
 * 交易执行环境（apps/execution，SIG-88）当辅助 worker 跑真身：写意图经真 `TradeExecutionRpc`、事件经真 Queue 回 bot，委托 / 交易策略 /
 * 交易审批结算经它的 HTTP（测试专用 binding `EXECUTION_HTTP`）。配置加载时打一次包（esbuild，约 1 s）。
 */
function buildExecutionWorker(): string {
  const out = path.join(BOT_ROOT, ".wrangler/execution-test-worker/index.mjs");
  const built = spawnSync(
    process.execPath,
    [path.join(BOT_ROOT, "../execution/scripts/build-test-worker.mjs"), out],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  if (built.status !== 0) throw new Error("building the execution test worker failed");
  return out;
}

const EXECUTION_TEST_WORKER = buildExecutionWorker();

/** 本地 Secrets Store（与 apps/execution 的 wrangler.local.jsonc 同 store / 同名 secret）：bot 侧经同名测试 binding 写入。 */
const LOCAL_SECRETS_STORE = "00000000000000000000000000000655";
const EXECUTION_SECRETS = {
  EXECUTION_DELEGATION_KEK: {
    store_id: LOCAL_SECRETS_STORE,
    secret_name: "EXECUTION_DELEGATION_KEK_LOCAL",
  },
  EXECUTION_ATTESTATION_KEY: {
    store_id: LOCAL_SECRETS_STORE,
    secret_name: "EXECUTION_DELEGATION_ATTESTATION_KEY_LOCAL",
  },
} as const;

/**
 * workers 池项目：所有者 DO / KV / service binding / WS 升级只在真 workerd 里成立（ADR-0051）。`integration` 与 `sentry` 两个项目
 * 共用这份 miniflare 配置，只差用例范围、预热与额外 binding。
 */
function workersProject(
  test: { name: string; include: string[]; exclude?: string[]; setupFiles?: string[] },
  extraBindings: Record<string, string> = {},
) {
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.local.jsonc" },
        miniflare: {
          outboundService: fakeOutbound,
          // 检索供应商 key 是 Worker secret（不在 wrangler 配置里），测试给替身认得的值。
          // SIGLA_ENV 按 staging 部署形态跑（用例打 bot.testnet.sigla.pro）：CORS 门的接线按真实 staging 白名单验。
          bindings: {
            // 最低客户端版本闸（ADR-0319 §6）：wrangler.local.jsonc 开着，集成用例不逐个带版本头；闸与本 Worker 的挂载另有专测。
            CLIENT_VERSION_NETWORK: "off",
            EXA_API_KEY: FAKE_EXA_KEY,
            TAVILY_API_KEY: FAKE_TAVILY_KEY,
            SIGLA_ENV: "staging",
            // 冷归档 staging 实测入口（SIGLA-2009）在测试里打开，预演 staging 的 seed / walk / archive。
            ARCHIVE_PROBE_TOKEN: "test-archive-probe-token",
            // 云电脑运营后台（SIGLA-2207）：封禁 / 解封按所有者，测试里固定一把 token。
            COMPUTER_ADMIN_TOKEN: "test-computer-admin-token",
            // Google OAuth app（SIGLA-2391）：替身认得的 client；端点不覆盖（按真主机名经 outboundService 落到替身）。
            GOOGLE_OAUTH_CLIENT_ID: FAKE_GOOGLE_CLIENT_ID,
            GOOGLE_OAUTH_CLIENT_SECRET: FAKE_GOOGLE_CLIENT_SECRET,
            // Google Picker（SIGLA-2401）：替身不校验，给一组形状合法的值。
            GOOGLE_PICKER_API_KEY: "fake-picker-api-key",
            GOOGLE_CLOUD_PROJECT_NUMBER: "123456789012",
            // Telegram 平台 bot（SIGLA-2400）：替身认得的 token 与 webhook secret；Bot API 按真主机名经 outboundService 落到替身。
            TELEGRAM_BOT_TOKEN: FAKE_TELEGRAM_BOT_TOKEN,
            TELEGRAM_WEBHOOK_SECRET: FAKE_TELEGRAM_WEBHOOK_SECRET,
            // Routine 入站 webhook（SIGLA-2439）：hooks 主机名按 staging 形态，MAC key 环给测试固定值。
            WEBHOOK_PUBLIC_ORIGIN: FAKE_WEBHOOK_PUBLIC_ORIGIN,
            ROUTINE_WEBHOOK_MAC_KEYS: FAKE_ROUTINE_WEBHOOK_MAC_KEYS,
            // 托管 OpenCode Go 的中转（ADR-0312 §7）：指到替身中转主机。中转 token 由用例自己写进 Secrets Store，没写的
            // 测试文件里 Go 候选读 key 失败被跳过、托管走 DeepSeek 直连。
            HOSTED_OPENCODE_GO_BASE_URL: FAKE_HOSTED_OPENCODE_GO_BASE_URL,
            ...extraBindings,
          },
          // webhook 突发层限流（SIGLA-2444）：整个集成测共用同一所有者打 hooks 入口，按部署值（10 / 30 每分钟）真计数会互相挤掉；
          // 这里放宽，「第 11 / 31 次回 429」由 routineWebhookLimits 集成测注入按部署值计数的替身来测（部署值由 wranglerConfig.test 守）。
          ratelimits: {
            WEBHOOK_ADDRESS_LIMITER: {
              namespace_id: "3021",
              simple: { limit: 100_000, period: 60 },
            },
            WEBHOOK_OWNER_LIMITER: {
              namespace_id: "3022",
              simple: { limit: 100_000, period: 60 },
            },
            // Channel 入站硬顶（SIGLA-2473）同理放宽；「超限只提示一次」由 KV `channel` 调低身份 DO 那层来测
            TELEGRAM_IDENTITY_LIMITER: {
              namespace_id: "3023",
              simple: { limit: 100_000, period: 60 },
            },
          },
          // 云电脑内存替身（SIGLA-2196）：容器进不了本池（SIGLA-2192 FINDINGS §6），BotComputer 见到这个测试专用 binding 就经桥
          // 走 `@sigla/bot/testing` 的替身；用例经同一 binding 的 `/control/<owner>` 脚本化与读回。
          // Workers AI 替身（SIGLA-2474）：部署配置的 `ai` 绑定在测试里换成 RPC 入口 `FakeAi`（只认 Telegram 替身造的语音），不打远端。
          serviceBindings: {
            COMPUTER_MACHINE: handleFakeComputerRequest,
            AI: { name: "sigla-test-ai", entrypoint: "FakeAi" },
            // 交易执行环境的 HTTP 面（委托 / 交易策略 / 答交易审批，SIG-88）：用例经它走两壳改连后的路径（SIG-89）
            EXECUTION_HTTP: { name: "sigla-local-execution" },
          },
          // 交易执行环境的委托根与 attestation key：同 store / 同名，用例经这两个测试 binding 写入（辅助 worker 读同一份）
          secretsStoreSecrets: {
            EXECUTION_DELEGATION_KEK: {
              store_id: EXECUTION_SECRETS.EXECUTION_DELEGATION_KEK.store_id,
              secret_name: EXECUTION_SECRETS.EXECUTION_DELEGATION_KEK.secret_name,
            },
            EXECUTION_ATTESTATION_KEY: {
              store_id: EXECUTION_SECRETS.EXECUTION_ATTESTATION_KEY.store_id,
              secret_name: EXECUTION_SECRETS.EXECUTION_ATTESTATION_KEY.secret_name,
            },
          },
          workers: [
            {
              name: "sigla-local-api",
              modules: true,
              scriptPath: "./tests/fakeServer.js",
              compatibilityDate: "2026-07-20",
              // 推送 Queue（与 wrangler.local.jsonc 的两条推送车道同名）的消费者替身：测试读回 bot 投的意图。
              queueConsumers: {
                "sigla-push-txn-local": { maxBatchTimeout: 0 },
                "sigla-push-social-local": { maxBatchTimeout: 0 },
              },
            },
            {
              name: "sigla-test-ai",
              modules: true,
              scriptPath: "./tests/fakeAi.js",
              compatibilityDate: "2026-07-20",
            },
            {
              // 交易执行环境真身（SIG-88，见 buildExecutionWorker）：bot 的 EXECUTION binding 与 Queue consumer 都连它
              name: "sigla-local-execution",
              modules: [{ type: "ESModule", path: EXECUTION_TEST_WORKER }],
              compatibilityDate: "2026-07-20",
              compatibilityFlags: ["nodejs_compat"],
              durableObjects: { EXECUTION_OWNER: { className: "ExecutionOwner", useSQLite: true } },
              serviceBindings: { SERVER: { name: "sigla-local-api", entrypoint: "SessionRpc" } },
              queueProducers: { EXECUTION_EVENTS: "sigla-execution-events-local" },
              analyticsEngineDatasets: { BOT_METRICS: { dataset: "sigla_bot_local" } },
              secretsStoreSecrets: {
                DELEGATION_KEK: EXECUTION_SECRETS.EXECUTION_DELEGATION_KEK,
                DELEGATION_ATTESTATION_KEY: EXECUTION_SECRETS.EXECUTION_ATTESTATION_KEY,
              },
              bindings: { HL_NETWORK: "testnet", SIGLA_ENV: "staging", HL_PLACE_ORDERS_MAX: "10" },
              outboundService: fakeOutbound,
            },
            {
              // strategy Worker 替身（SIGLA-1876）：`StrategyRpc` 命名入口，回固定结果、记下调用。
              name: "sigla-local-strategy",
              modules: true,
              scriptPath: "./tests/fakeStrategy.js",
              compatibilityDate: "2026-07-20",
            },
          ],
        },
      }),
    ],
    test: {
      ...test,
      // 用例超时只当挂死探测，不当性能断言（SIGLA-2321）：热缓存下各用例在 1–3 s 内，但本机 / CI 负载高时 CPU 被摊薄，
      // 实测 load ≈ 400（12 核）下同样的用例要 15–26 s。冷编译已挪进共享预热（setupFiles）；用例里的等待一律按条件轮询。
      testTimeout: 60_000,
      // 钩子（建所有者 / 删全部 bot / 重置 DO）同样要等 DO 往返：默认 10 s 在高负载下不够（SIGLA-2321）。
      hookTimeout: 60_000,
    },
  };
}

/** 假 DSN（ingest 主机经 outboundService 落到 599，不出网）：`sentry` 项目里 Worker 与 DO 都按「配了 DSN」走 Sentry 包裹。 */
const FAKE_SENTRY_DSN = "https://publickey@o0.ingest.sentry.io/1";

/**
 * `sentry` 项目（SIG-56）：`*.sentry.integration.test.ts` 在配了 DSN 的 Worker / DO 里跑（不挂共享预热：文件里第一次初始化的 Sentry
 * client 必须是用例的记录 transport）。`SENTRY_REGRESSION=1` 时把全部集成测也收进来，按「DO 已经 Sentry 包裹」再跑一遍做回归。
 */
const sentryRegression = process.env["SENTRY_REGRESSION"] === "1";

export default defineConfig({
  test: {
    projects: [
      {
        // node 池：DO 迁移快照闸（只增不改）+ 行为 eval 回放闸（SIGLA-1839，tests/eval）。
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts", "tests/eval/**/*.test.ts", "scripts/**/*.test.ts"],
          exclude: ["src/**/*.integration.test.ts"],
        },
      },
      workersProject({
        name: "integration",
        include: ["src/**/*.integration.test.ts"],
        exclude: ["src/**/*.sentry.integration.test.ts"],
        // 共享预热：冷编译 + 首个 DO 初始化不计进文件里第一例的超时（SIGLA-2321）。
        setupFiles: ["./tests/testing/integrationWarmup.ts"],
      }),
      workersProject(
        sentryRegression
          ? {
              name: "sentry",
              include: ["src/**/*.integration.test.ts"],
              setupFiles: ["./tests/testing/integrationWarmup.ts"],
            }
          : { name: "sentry", include: ["src/**/*.sentry.integration.test.ts"] },
        { SENTRY_DSN: FAKE_SENTRY_DSN },
      ),
    ],
  },
});
