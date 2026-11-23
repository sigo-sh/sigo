/**
 * 部署配置不变量（ADR-0188 §2.7）：两 env 镜像、env ≠ HL 网、USER_DB 永不进 bot。
 * wrangler 具名 env 不继承顶层 bindings——漏抄一条只会在那个 env 部署后才炸，故在这里机器比对。
 */
import { describe, expect, it } from "vitest";

import { readWranglerConfig, type WranglerEnvConfig } from "../tests/testing/wranglerConfig";
import { NIGHTLY_EVAL_WORKFLOW_NAME } from "./eval/nightly";
import { BOT_CRONS } from "./platform/crons";

const config = readWranglerConfig("wrangler.jsonc");
const local = readWranglerConfig("wrangler.local.jsonc");
const testnet: WranglerEnvConfig = config;
const mainnet: WranglerEnvConfig = config.env?.mainnet ?? {};

/** 只在 staging 的 eval 绑定（SIGLA-2021 召回段 DO）：不进镜像比对，由下面的「只绑 staging」单独守。 */
const STAGING_ONLY_DURABLE_OBJECTS = new Set(["RECALL_EVAL"]);

function bindingNames(env: WranglerEnvConfig) {
  return {
    vars: Object.keys(env.vars ?? {}).sort(),
    durableObjects: (env.durable_objects?.bindings ?? []).filter(
      (binding) => !STAGING_ONLY_DURABLE_OBJECTS.has(binding.name),
    ),
    kv: (env.kv_namespaces ?? []).map((kv) => kv.binding).sort(),
    services: (env.services ?? []).map(({ binding, entrypoint }) => ({ binding, entrypoint })),
    secrets: (env.secrets_store_secrets ?? []).map((secret) => secret.binding).sort(),
    queues: (env.queues?.producers ?? []).map((producer) => producer.binding).sort(),
    metrics: (env.analytics_engine_datasets ?? []).map((dataset) => dataset.binding).sort(),
    ratelimits: (env.ratelimits ?? []).map((limit) => limit.name).sort(),
  };
}

describe("apps/bot wrangler 配置", () => {
  it("两 env 的 Worker 名与 Custom Domain", () => {
    expect(testnet.name).toBe("sigla-bot-testnet");
    expect(mainnet.name).toBe("sigla-bot-mainnet");
    expect(testnet.routes).toEqual([
      { pattern: "bot.testnet.sigla.pro", custom_domain: true },
      { pattern: "hooks.testnet.sigla.pro", custom_domain: true },
    ]);
    expect(mainnet.routes).toEqual([
      { pattern: "bot.sigla.pro", custom_domain: true },
      { pattern: "hooks.sigla.pro", custom_domain: true },
    ]);
  });

  it("Routine 入站 webhook 的对外 origin 与 hooks 路由同一个主机名（SIGLA-2439，ADR-0305 §2）", () => {
    expect(testnet.vars?.WEBHOOK_PUBLIC_ORIGIN).toBe("https://hooks.testnet.sigla.pro");
    expect(mainnet.vars?.WEBHOOK_PUBLIC_ORIGIN).toBe("https://hooks.sigla.pro");
    // MAC key 环是 Worker secret，永不进部署配置
    for (const env of [testnet, mainnet, local]) {
      expect(JSON.stringify(env.vars ?? {})).not.toContain("ROUTINE_WEBHOOK_MAC_KEYS");
    }
  });

  it("webhook 突发层限流与 Channel 入站硬顶两网都声明：每地址 10 / 60 s、每所有者 30 / 60 s、每 Telegram 身份 30 / 60 s，namespace 互不相同（SIGLA-2444 / SIGLA-2473）", () => {
    const limits = (env: WranglerEnvConfig) =>
      Object.fromEntries((env.ratelimits ?? []).map((limit) => [limit.name, limit.simple]));
    for (const env of [testnet, mainnet, local]) {
      expect(limits(env)).toEqual({
        WEBHOOK_ADDRESS_LIMITER: { limit: 10, period: 60 },
        WEBHOOK_OWNER_LIMITER: { limit: 30, period: 60 },
        TELEGRAM_IDENTITY_LIMITER: { limit: 30, period: 60 },
      });
    }
    // ratelimits 不被 env 继承：mainnet 另声明、namespace_id 在账户内唯一
    const namespaces = [testnet, mainnet, local].flatMap((env) =>
      (env.ratelimits ?? []).map((limit) => limit.namespace_id),
    );
    expect(new Set(namespaces).size).toBe(namespaces.length);
  });

  it("testnet / mainnet / local 的 binding 形状一致（具名 env 不继承，逐项重声明）", () => {
    // 唯一例外：mainnet 暂不绑托管 Go 中转 token（secret 待大佬确认后才建，ADR-0312 §9；`HOSTED_OPENCODE_GO_BASE_URL` 为空时代码不碰它）
    const testnetShape = bindingNames(testnet);
    expect(bindingNames(mainnet)).toEqual({
      ...testnetShape,
      secrets: testnetShape.secrets.filter((name) => name !== "HOSTED_OPENCODE_GO_API_KEY"),
    });
    expect(bindingNames(local)).toEqual(bindingNames(testnet));
  });

  it("HL 端点不进部署配置（只给网络名，端点由 kernel NetworkConfig 推出）", () => {
    for (const env of [testnet, mainnet, local]) {
      expect(JSON.stringify(env.vars ?? {})).not.toMatch(/hyperliquid|INFO_URL/i);
    }
  });

  it("无委托授权时 venue 读跟部署网络：staging / 本地 = testnet、生产 = mainnet（SIGLA-1821）", () => {
    expect(testnet.vars?.HL_NETWORK).toBe("testnet");
    expect(mainnet.vars?.HL_NETWORK).toBe("mainnet");
    expect(local.vars?.HL_NETWORK).toBe("testnet");
  });

  it("service binding 指向同 env 的 server 会话 RPC 入口、strategy 的 StrategyRpc 入口（SIGLA-1876）与交易执行环境的 TradeExecutionRpc 入口（SIG-88）", () => {
    expect(testnet.services).toEqual([
      { binding: "SERVER", service: "sigla-api-testnet", entrypoint: "SessionRpc" },
      { binding: "STRATEGY", service: "sigla-strategy-testnet", entrypoint: "StrategyRpc" },
      { binding: "EXECUTION", service: "sigla-execution-testnet", entrypoint: "TradeExecutionRpc" },
    ]);
    expect(mainnet.services).toEqual([
      { binding: "SERVER", service: "sigla-api-mainnet", entrypoint: "SessionRpc" },
      { binding: "STRATEGY", service: "sigla-strategy-mainnet", entrypoint: "StrategyRpc" },
      { binding: "EXECUTION", service: "sigla-execution-mainnet", entrypoint: "TradeExecutionRpc" },
    ]);
    expect(local.services).toEqual([
      { binding: "SERVER", service: "sigla-local-api", entrypoint: "SessionRpc" },
      { binding: "STRATEGY", service: "sigla-local-strategy", entrypoint: "StrategyRpc" },
      { binding: "EXECUTION", service: "sigla-local-execution", entrypoint: "TradeExecutionRpc" },
    ]);
  });

  it("推送两车道：bot 只做 producer，两条车道都绑（sink 按 pushLaneOf 选），没有旧的单条 PUSH_QUEUE（SIG-131）；消费交易执行环境的事件（SIG-88）", () => {
    for (const [config, net] of [
      [testnet, "testnet"],
      [mainnet, "mainnet"],
    ] as const) {
      expect(config.queues).toEqual({
        producers: [
          { binding: "PUSH_TXN_QUEUE", queue: `sigla-push-txn-${net}` },
          { binding: "PUSH_SOCIAL_QUEUE", queue: `sigla-push-social-${net}` },
        ],
        // 交易执行环境的外发事件（SIG-88）：bot 是唯一消费者
        consumers: [
          {
            queue: `sigla-execution-events-${net}`,
            max_batch_timeout: 1,
            max_retries: 5,
            dead_letter_queue: `sigla-execution-events-dlq-${net}`,
          },
          // 死信也有消费者（SIG-47）：只留痕 + 告警，不重放
          { queue: `sigla-execution-events-dlq-${net}`, max_batch_timeout: 1, max_retries: 0 },
        ],
      });
    }
  });

  it("两 env 的 KV 不共用一个 namespace", () => {
    expect(mainnet.kv_namespaces?.[0]?.id).not.toBe(testnet.kv_namespaces?.[0]?.id);
  });

  it("凭证 KEK / token MAC 根 + 托管平台 key：两 env 同一个 store（账户只允许一个）、各自的 secret；委托根与 attestation key 不绑本 Worker（SIG-88）", () => {
    const STORE = "25cb280724aa4540a57b18f95a8da86f";
    // 内部密钥（KEK / attestation key）随改名重生，用带 SIGLA_ 前缀的新 secret（ADR-0304）；第三方托管 key 沿用
    for (const [env, suffix] of [
      [testnet, "TESTNET"],
      [mainnet, "MAINNET"],
    ] as const) {
      expect(env.secrets_store_secrets).toEqual([
        {
          binding: "CREDENTIAL_KEK",
          store_id: STORE,
          secret_name: `SIGLA_BOT_CREDENTIAL_KEK_${suffix}`,
        },
        // 两根密钥各自独立（SIG-82，ADR-0320 §9）；委托根随交易执行环境只绑 apps/execution（SIG-88）
        {
          binding: "TOKEN_MAC_ROOT",
          store_id: STORE,
          secret_name: `SIGLA_BOT_TOKEN_MAC_ROOT_${suffix}`,
        },
        {
          binding: "HOSTED_DEEPSEEK_API_KEY",
          store_id: STORE,
          secret_name: `BOT_HOSTED_DEEPSEEK_API_KEY_${suffix}`,
        },
        {
          binding: "HOSTED_OPENROUTER_API_KEY",
          store_id: STORE,
          secret_name: `BOT_HOSTED_OPENROUTER_API_KEY_${suffix}`,
        },
        // 托管 Go 中转 token：mainnet 的 secret 待大佬确认后才建（ADR-0312 §9），secret 不存在时 deploy 失败，故 mainnet 暂不绑
        ...(suffix === "TESTNET"
          ? [
              {
                binding: "HOSTED_OPENCODE_GO_API_KEY",
                store_id: STORE,
                secret_name: `BOT_HOSTED_OPENCODE_GO_API_KEY_${suffix}`,
              },
            ]
          : []),
      ]);
    }
    for (const secret of local.secrets_store_secrets ?? []) expect(secret.store_id).not.toBe(STORE);
  });

  it("托管 OpenCode Go 经平台中转出站（ADR-0312 §7）：testnet 指中转；mainnet 待大佬确认前留空（§9）；本地留空", () => {
    expect(testnet.vars?.HOSTED_OPENCODE_GO_BASE_URL).toBe(
      "https://opencode-relay.sigla.pro/inference/go/v1",
    );
    expect(mainnet.vars?.HOSTED_OPENCODE_GO_BASE_URL).toBe("");
    expect(local.vars?.HOSTED_OPENCODE_GO_BASE_URL).toBe("");
  });

  it("运营指标：各 env 写自己的 AE dataset，cron SQL 点名的 dataset 与绑定同值（SIGLA-1665）", () => {
    for (const env of [testnet, mainnet, local]) {
      expect(env.analytics_engine_datasets?.[0]?.dataset).toBe(env.vars?.BOT_METRICS_DATASET);
    }
    expect(testnet.vars?.BOT_METRICS_DATASET).toBe("sigla_bot_testnet");
    expect(mainnet.vars?.BOT_METRICS_DATASET).toBe("sigla_bot_mainnet");
  });

  it("部署环境 SIGLA_ENV 各 env 钉死：CORS 白名单按它取，错了会让生产放行 localhost（ADR-0222）", () => {
    expect(testnet.vars?.SIGLA_ENV).toBe("staging");
    expect(mainnet.vars?.SIGLA_ENV).toBe("production");
    expect(local.vars?.SIGLA_ENV).toBe("local");
  });

  it("红线 / 平台软闸（托管 + 云电脑）/ 桌面节点事故告警 cron 与 Analytics SQL binding 两个部署 env 都有，cron 与 scheduled 分派同值；本地没有（无本地实现，测试不打远端）", () => {
    for (const env of [testnet, mainnet]) {
      expect(env.triggers).toEqual({
        crons: [BOT_CRONS.hourly, BOT_CRONS.budget, BOT_CRONS.desktopIncident],
      });
      expect(env.analytics).toEqual({ binding: "ANALYTICS_SQL" });
    }
    expect(local.analytics).toBeUndefined();
    expect(local.triggers).toBeUndefined();
  });

  it("Workers AI 绑定（语音转写，SIGLA-2474）两个部署 env 都有；本地没有（无本地实现，测试换替身、不打远端）", () => {
    for (const env of [testnet, mainnet]) expect(env.ai).toEqual({ binding: "AI" });
    expect(local.ai).toBeUndefined();
  });

  it("nightly eval Workflow 只绑 staging：生产与本地没有绑定、没有定时（SIGLA-2017，生产不绑 eval）", () => {
    expect(testnet.workflows).toEqual([
      {
        name: NIGHTLY_EVAL_WORKFLOW_NAME,
        binding: "NIGHTLY_EVAL",
        class_name: "NightlyEvalWorkflow",
        schedules: "17 19 * * *",
        concurrency: { limit: 1 },
      },
    ]);
    expect(mainnet.workflows).toBeUndefined();
    expect(local.workflows).toBeUndefined();
    // key 不进任何配置（只作 staging Worker secret）
    expect(JSON.stringify([config, local])).not.toContain("BOT_EVAL_DEEPSEEK_API_KEY");
  });

  it("召回段的 eval 专用 DO 只绑 staging：生产与本地没有 RECALL_EVAL（SIGLA-2021）", () => {
    expect(testnet.durable_objects?.bindings).toContainEqual({
      name: "RECALL_EVAL",
      class_name: "RecallEvalIndex",
    });
    for (const env of [mainnet, local]) {
      expect(env.durable_objects?.bindings.map((binding) => binding.name)).toEqual([
        "BOT_OWNER",
        "COMPUTER",
        "TELEGRAM_IDENTITY",
      ]);
    }
  });

  it("Telegram 身份索引 DO 两网都绑、都随 new_sqlite_classes 登记（SIGLA-2467，ADR-0306 §3）", () => {
    for (const env of [testnet, mainnet, local]) {
      expect(env.durable_objects?.bindings).toContainEqual({
        name: "TELEGRAM_IDENTITY",
        class_name: "TelegramIdentity",
      });
    }
    for (const migrations of [
      config.migrations,
      config.env?.mainnet?.migrations ?? config.migrations,
      local.migrations,
    ]) {
      expect(migrations?.at(-1)).toMatchObject({ new_sqlite_classes: ["TelegramIdentity"] });
    }
  });

  it("云电脑容器只在两个部署 env：BotComputer、durable_object 调度、镜像 base 由仓库 Dockerfile 构建；本地 / 测试配置没有（SIGLA-2192 FINDINGS §6）", () => {
    const expected = [
      {
        class_name: "BotComputer",
        scheduling_policy: "durable_object",
        images: { base: { dockerfile: "./computer/Dockerfile" } },
      },
    ];
    expect(testnet.containers).toEqual(expected);
    expect(mainnet.containers).toEqual(expected);
    expect(local.containers).toBeUndefined();
  });

  it("云电脑替身桥 COMPUTER_MACHINE 永不进部署 / 本地配置（只在 vitest 的 miniflare bindings 里）", () => {
    expect(JSON.stringify([config, local])).not.toContain("COMPUTER_MACHINE");
  });

  it("USER_DB 不出现在 apps/bot（只绑 server）", () => {
    for (const env of [testnet, mainnet, local]) expect(env.d1_databases).toBeUndefined();
    expect(JSON.stringify([config, local])).not.toContain("USER_DB");
  });
});
