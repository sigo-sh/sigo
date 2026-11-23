// bot 本地 dev 的声明式计划（SIGLA-2509）：本地 state 在哪、启动前 seed 什么、托管 provider 指哪。
// `scripts/dev.mjs` 照它执行（node 原生 type stripping 直接 import 本文件，只用可擦除语法），`local-dev-plan.test.ts`
// 对着 domain 的 fail-closed 判定与 `wrangler.local.jsonc` 的声明校验它——seed 与配置 / schema 漂移即红。
import path from "node:path";

/** 读到的启动环境：只认托管 provider 的真 key（设了 = 连真 provider）。 */
interface ProviderKeyEnv {
  readonly BOT_HOSTED_DEEPSEEK_API_KEY?: string;
  readonly BOT_HOSTED_OPENROUTER_API_KEY?: string;
}

interface ProviderBaseUrlOverrides {
  DEEPSEEK_BASE_URL?: string;
  OPENROUTER_BASE_URL?: string;
}

/** `wrangler.local.jsonc` 里全部 `secrets_store_secrets` 的本地 store。 */
export const LOCAL_SECRETS_STORE_ID = "00000000000000000000000000000655";

/** 替身 provider 认得的 key（场景词见 `@sigla/model-access/testing` 的 fakeProviders）。 */
const FAKE_PROVIDER_KEY = "sk-ok-0123456789abcdefwxyz";

/**
 * 每个 Worker 各自一份本地 state（wrangler 缺省位置）：跨 Worker 只经 dev registry 的 service binding 说话，
 * 不共用 miniflare 存储——共用会让并发初始化撞锁，混版本 workerd 撞 `_cf_ALARM` schema。
 */
export function botLocalStatePath(botRoot: string): string {
  return path.join(botRoot, ".wrangler/state");
}

export interface SecretSeed {
  readonly name: string;
  readonly value: string;
}

/** 启动前写进本地 Secrets Store 的 secret（同名覆盖，幂等）；远端两 env 由维护人在 Secrets Store 里建，永不用这些值。 */
export function localSecretSeeds(env: ProviderKeyEnv): readonly SecretSeed[] {
  return [
    // 模型凭证 KEK（SIGLA-1655）：固定 dev 值。
    { name: "BOT_CREDENTIAL_KEK_LOCAL", value: `1:${Buffer.alloc(32, 0x42).toString("base64")}` },
    // token MAC 根（SIG-82）：与凭证 KEK 取不同的固定 dev 值，两根互不相通（委托根与 attestation key 在 apps/execution，SIG-88）。
    { name: "BOT_TOKEN_MAC_ROOT_LOCAL", value: `1:${Buffer.alloc(32, 0x44).toString("base64")}` },
    // 托管模型平台 key（SIGLA-1945 / SIGLA-2397）：缺省替身 key，配 providerOverrides 指本地替身；设了真 key 就连真 provider。
    {
      name: "BOT_HOSTED_DEEPSEEK_API_KEY_LOCAL",
      value: env.BOT_HOSTED_DEEPSEEK_API_KEY ?? FAKE_PROVIDER_KEY,
    },
    {
      name: "BOT_HOSTED_OPENROUTER_API_KEY_LOCAL",
      value: env.BOT_HOSTED_OPENROUTER_API_KEY ?? FAKE_PROVIDER_KEY,
    },
    // 托管 OpenCode Go 中转 token（ADR-0312 §7）：本地 vars.HOSTED_OPENCODE_GO_BASE_URL 留空，Go 候选被跳过，只占位让绑定可读。
    { name: "BOT_HOSTED_OPENCODE_GO_API_KEY_LOCAL", value: FAKE_PROVIDER_KEY },
  ];
}

export interface KvSeed {
  readonly binding: string;
  readonly key: string;
  readonly value: unknown;
}

/**
 * 全新 state 缺了就补的 KV 键（只补缺键、不覆盖：`dev-session.mjs --paused` 造的维护态重启后仍在）。
 * 只列 fail-closed 的键——其余键缺省即有安全默认值。
 */
export function localKvSeeds(): readonly KvSeed[] {
  return [{ binding: "BOT_CONFIG", key: "paused", value: { v: 1, paused: false } }];
}

/** 没给真 key 的托管 provider 把 API 根指向本地替身（`--var` 注入，不写 `.dev.vars`：后者会污染集成测试）。 */
export function providerOverrides(
  env: ProviderKeyEnv,
  fakeOrigin: string,
): Readonly<ProviderBaseUrlOverrides> {
  const overrides: ProviderBaseUrlOverrides = {};
  if (env.BOT_HOSTED_DEEPSEEK_API_KEY === undefined) {
    overrides.DEEPSEEK_BASE_URL = `${fakeOrigin}/deepseek`;
  }
  if (env.BOT_HOSTED_OPENROUTER_API_KEY === undefined) {
    overrides.OPENROUTER_BASE_URL = `${fakeOrigin}/openrouter`;
  }
  return overrides;
}
