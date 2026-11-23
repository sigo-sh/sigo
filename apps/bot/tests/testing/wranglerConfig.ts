import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "jsonc-parser";

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** wrangler 配置里本包关心的字段（测试只读）。 */
export interface WranglerEnvConfig {
  readonly name?: string;
  readonly vars?: {
    readonly INFO_URL?: string;
    readonly BOT_METRICS_DATASET?: string;
    readonly HL_NETWORK?: string;
    readonly SIGLA_ENV?: string;
    readonly WEBHOOK_PUBLIC_ORIGIN?: string;
    readonly HOSTED_OPENCODE_GO_BASE_URL?: string;
  };
  readonly routes?: readonly { readonly pattern: string; readonly custom_domain?: boolean }[];
  readonly durable_objects?: { readonly bindings: readonly { name: string; class_name: string }[] };
  readonly migrations?: readonly unknown[];
  readonly containers?: readonly unknown[];
  readonly kv_namespaces?: readonly { readonly binding: string; readonly id: string }[];
  readonly services?: readonly { binding: string; service: string; entrypoint?: string }[];
  readonly d1_databases?: readonly unknown[];
  readonly queues?: { readonly producers?: readonly { binding: string; queue: string }[] };
  readonly analytics_engine_datasets?: readonly {
    readonly binding: string;
    readonly dataset: string;
  }[];
  readonly analytics?: { readonly binding: string };
  readonly ai?: { readonly binding: string };
  readonly ratelimits?: readonly {
    readonly name: string;
    readonly namespace_id: string;
    readonly simple: { readonly limit: number; readonly period: number };
  }[];
  readonly triggers?: { readonly crons?: readonly string[] };
  readonly workflows?: readonly {
    readonly name: string;
    readonly binding: string;
    readonly class_name: string;
    readonly schedules?: string | readonly string[];
    readonly concurrency?: { readonly limit: number };
  }[];
  readonly secrets_store_secrets?: readonly {
    readonly binding: string;
    readonly store_id: string;
    readonly secret_name: string;
  }[];
}

export interface WranglerConfig extends WranglerEnvConfig {
  readonly env?: { readonly mainnet?: WranglerEnvConfig };
}

export function readWranglerConfig(file: string): WranglerConfig {
  return parse(readFileSync(path.join(BOT_ROOT, file), "utf8")) as WranglerConfig;
}
