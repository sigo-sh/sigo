import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

// 部署配置 ↔ 原生共享样本的一致性闸（SIGLA-1629）：原生信任的 origin / chainId 必须与各 Worker 的 vars 逐字相同，
// USER_DB 与限流按 env 独立，mainnet 不得借用 testnet 数据。
const configPath = fileURLToPath(new URL("../../../wrangler.jsonc", import.meta.url));
const vectors = JSON.parse(
  readFileSync(
    new URL("../../../../../docs/api/user-foundation/siwe-login-vectors.json", import.meta.url),
    "utf8",
  ),
) as { trustedConfigs: Record<"testnet" | "mainnet", { origin: string; chainId: number }> };

// 只取本闸关心的字段；按 wrangler 的 env 继承规则解析（d1_databases / ratelimits 不继承）。
interface WorkerConfig {
  name: string;
  vars: Record<string, unknown>;
  d1_databases: { binding: string; database_name: string; database_id?: string }[];
  ratelimits: { name: string; namespace_id: string }[];
  r2_buckets: { binding: string; bucket_name: string }[];
  services: { binding: string; service: string; entrypoint?: string }[];
}
const testnet: WorkerConfig = unstable_readConfig({ config: configPath });
const mainnet: WorkerConfig = unstable_readConfig({ config: configPath, env: "mainnet" });
const local: WorkerConfig = unstable_readConfig({
  config: fileURLToPath(new URL("../../../wrangler.local.jsonc", import.meta.url)),
});
const USER_LIMITS = [
  "USER_LIMIT_5",
  "USER_LIMIT_10",
  "USER_LIMIT_30",
  "USER_LIMIT_60",
  "USER_LIMIT_120",
];

function userDb(config: WorkerConfig) {
  return config.d1_databases.find((db) => db.binding === "USER_DB");
}

describe("user auth deployment config", () => {
  it.each([
    ["testnet", testnet],
    ["mainnet", mainnet],
  ] as const)("%s vars match the native trusted config", (env, config) => {
    const trusted = vectors.trustedConfigs[env];
    expect(config.vars).toMatchObject({
      USER_AUTH_ORIGIN: trusted.origin,
      USER_AUTH_CHAIN_ID: String(trusted.chainId),
    });
  });

  it("SIGLA_ENV 钉死部署环境：CORS 白名单按它取，错了会让生产放行 localhost（ADR-0222）", () => {
    expect(testnet.vars["SIGLA_ENV"]).toBe("staging");
    expect(mainnet.vars["SIGLA_ENV"]).toBe("production");
  });

  it("testnet binds its own USER_DB with the users migrations", () => {
    expect(testnet.name).toBe("sigla-api-testnet");
    expect(userDb(testnet)).toMatchObject({
      database_name: "sigla-users-testnet",
      database_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      migrations_dir: "migrations/users",
    });
  });

  it("mainnet binds its own USER_DB, never testnet user data", () => {
    expect(mainnet.name).toBe("sigla-api-mainnet");
    const db = userDb(mainnet);
    // Web 只剩扫码配对登录（ADR-0207 §8）：mainnet 漏绑 = 生产无登录方式。
    expect(db).toMatchObject({
      database_name: "sigla-users-mainnet",
      database_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      migrations_dir: "migrations/users",
    });
    expect(db?.database_id).not.toBe(userDb(testnet)?.database_id);
  });

  it("each env declares all user rate limits in its own namespaces", () => {
    const namespaces = (config: WorkerConfig) =>
      new Map(config.ratelimits.map((limit) => [limit.name, limit.namespace_id]));
    const t = namespaces(testnet);
    const m = namespaces(mainnet);
    for (const name of USER_LIMITS) {
      expect(t.get(name)).toBeDefined();
      expect(m.get(name)).toBeDefined();
      expect(m.get(name)).not.toBe(t.get(name));
    }
  });
});

describe("user avatar media deployment config", () => {
  it("testnet / mainnet 各绑自己的头像桶与公开域，互不借用（SIGLA-1935）", () => {
    const bucket = (config: WorkerConfig) =>
      config.r2_buckets.find((b) => b.binding === "USER_MEDIA")?.bucket_name;
    expect(bucket(testnet)).toBe("sigla-media-testnet");
    expect(bucket(mainnet)).toBe("sigla-media-mainnet");
    expect(testnet.vars["MEDIA_PUBLIC_ORIGIN"]).toBe("https://media.testnet.sigla.pro");
    expect(mainnet.vars["MEDIA_PUBLIC_ORIGIN"]).toBe("https://media.sigla.pro");
  });
});

describe("私信图片 media deployment config", () => {
  it("testnet / mainnet 各绑自己的私有 DM 桶，且都声明 Images binding（SIGLA-2144）", () => {
    const bucket = (config: WorkerConfig) =>
      config.r2_buckets.find((b) => b.binding === "DM_MEDIA")?.bucket_name;
    expect(bucket(testnet)).toBe("sigla-dm-media-testnet");
    expect(bucket(mainnet)).toBe("sigla-dm-media-mainnet");
    expect((testnet as { images?: { binding?: string } }).images?.binding).toBe("IMAGES");
    expect((mainnet as { images?: { binding?: string } }).images?.binding).toBe("IMAGES");
  });
});

describe("会话撤销推送 deployment config", () => {
  it("testnet / mainnet / local 各绑同 env 的 bot `SessionRevokeRpc` 命名入口（SIGLA-1906，ADR-0310）", () => {
    const binding = (config: WorkerConfig) =>
      config.services.find((service) => service.binding === "BOT_SESSIONS");
    expect(binding(testnet)).toEqual({
      binding: "BOT_SESSIONS",
      service: "sigla-bot-testnet",
      entrypoint: "SessionRevokeRpc",
    });
    expect(binding(mainnet)).toEqual({
      binding: "BOT_SESSIONS",
      service: "sigla-bot-mainnet",
      entrypoint: "SessionRevokeRpc",
    });
    expect(binding(local)).toEqual({
      binding: "BOT_SESSIONS",
      service: "sigla-local-bot",
      entrypoint: "SessionRevokeRpc",
    });
  });
});
