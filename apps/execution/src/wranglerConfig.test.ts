// 部署配置不变量（SIG-88，ADR-0320 §1）：委托 key 只在本 Worker——委托根与 attestation key 只绑这里（bot 的配置里没有，见 apps/bot 的
// wranglerConfig.test.ts）；只依赖 server（会话复验），不绑 bot / strategy（Worker 依赖成 DAG）；两 env 同构、资源按网络分开。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "jsonc-parser";
import { describe, expect, it } from "vitest";

interface WranglerEnv {
  readonly name?: string;
  readonly routes?: readonly { readonly pattern: string; readonly custom_domain?: boolean }[];
  readonly durable_objects?: { readonly bindings: readonly { name: string; class_name: string }[] };
  readonly migrations?: readonly unknown[];
  readonly services?: readonly { binding: string; service: string; entrypoint?: string }[];
  readonly queues?: {
    readonly producers?: readonly { binding: string; queue: string }[];
    readonly consumers?: readonly unknown[];
  };
  readonly analytics_engine_datasets?: readonly { binding: string; dataset: string }[];
  readonly vars?: Readonly<Record<string, string>>;
  readonly secrets_store_secrets?: readonly {
    binding: string;
    store_id: string;
    secret_name: string;
  }[];
  readonly kv_namespaces?: readonly unknown[];
  readonly d1_databases?: readonly unknown[];
  readonly env?: { readonly mainnet?: WranglerEnv };
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => parse(readFileSync(path.join(ROOT, file), "utf8")) as WranglerEnv;
const testnet = read("wrangler.jsonc");
const mainnet = testnet.env?.mainnet ?? {};
const local = read("wrangler.local.jsonc");

describe("apps/execution 部署配置", () => {
  it("两 env 的 Worker 名 / 域名按网络分开", () => {
    expect(testnet.name).toBe("sigla-execution-testnet");
    expect(mainnet.name).toBe("sigla-execution-mainnet");
    expect(testnet.routes).toEqual([
      { pattern: "execution.testnet.sigla.pro", custom_domain: true },
    ]);
    expect(mainnet.routes).toEqual([{ pattern: "execution.sigla.pro", custom_domain: true }]);
    expect(testnet.vars?.["HL_NETWORK"]).toBe("testnet");
    expect(mainnet.vars?.["HL_NETWORK"]).toBe("mainnet");
    expect(local.vars?.["HL_NETWORK"]).toBe("testnet");
  });

  it("只依赖 server 的会话复验：不绑 bot / strategy（ADR-0320 §1，Worker 依赖成 DAG）", () => {
    expect(testnet.services).toEqual([
      { binding: "SERVER", service: "sigla-api-testnet", entrypoint: "SessionRpc" },
    ]);
    expect(mainnet.services).toEqual([
      { binding: "SERVER", service: "sigla-api-mainnet", entrypoint: "SessionRpc" },
    ]);
    expect(local.services).toEqual([
      { binding: "SERVER", service: "sigla-local-api", entrypoint: "SessionRpc" },
    ]);
  });

  it("所有者 DO 一个、外发事件 Queue 只做 producer（bot / strategy 各消费一条）", () => {
    for (const config of [testnet, mainnet, local]) {
      expect(config.durable_objects?.bindings).toEqual([
        { name: "EXECUTION_OWNER", class_name: "ExecutionOwner" },
      ]);
      expect(config.queues?.consumers).toBeUndefined();
    }
    expect(testnet.queues?.producers).toEqual([
      { binding: "EXECUTION_EVENTS", queue: "sigla-execution-events-testnet" },
      { binding: "EXECUTION_STRATEGY_EVENTS", queue: "sigla-execution-strategy-events-testnet" },
    ]);
    expect(mainnet.queues?.producers).toEqual([
      { binding: "EXECUTION_EVENTS", queue: "sigla-execution-events-mainnet" },
      { binding: "EXECUTION_STRATEGY_EVENTS", queue: "sigla-execution-strategy-events-mainnet" },
    ]);
  });

  it("委托根与 attestation key 只绑这里：两 env 同一个 store、各自的 secret（沿用 SIG-82 建的同一份）", () => {
    const STORE = "25cb280724aa4540a57b18f95a8da86f";
    for (const [config, suffix] of [
      [testnet, "TESTNET"],
      [mainnet, "MAINNET"],
    ] as const) {
      expect(config.secrets_store_secrets).toEqual([
        {
          binding: "DELEGATION_KEK",
          store_id: STORE,
          secret_name: `SIGLA_BOT_DELEGATION_KEK_${suffix}`,
        },
        {
          binding: "DELEGATION_ATTESTATION_KEY",
          store_id: STORE,
          secret_name: `SIGLA_BOT_DELEGATION_ATTESTATION_KEY_${suffix}`,
        },
      ]);
    }
  });

  it("不碰用户库与 bot 的 KV（ADR-0188）", () => {
    for (const config of [testnet, mainnet, local]) {
      expect(config.d1_databases).toBeUndefined();
      expect(config.kv_namespaces).toBeUndefined();
    }
  });
});
