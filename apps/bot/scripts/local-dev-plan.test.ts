import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "jsonc-parser";
import { describe, expect, it } from "vitest";

import { BOT_CONFIG_KEYS, resolveBotAccess } from "@sigla/bot/server";

import {
  botLocalStatePath,
  LOCAL_SECRETS_STORE_ID,
  localKvSeeds,
  localSecretSeeds,
  providerOverrides,
} from "./local-dev-plan";

const botRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface LocalWranglerConfig {
  readonly kv_namespaces: readonly { readonly binding: string }[];
  readonly secrets_store_secrets: readonly {
    readonly store_id: string;
    readonly secret_name: string;
  }[];
}

const localConfig = parse(
  readFileSync(path.join(botRoot, "wrangler.local.jsonc"), "utf8"),
) as LocalWranglerConfig;

describe("bot 本地 dev 计划（SIGLA-2509）", () => {
  it("本地 state 落在 bot 自己的目录，不与 server 共用", () => {
    const state = botLocalStatePath(botRoot);
    expect(state).toBe(path.join(botRoot, ".wrangler/state"));
    expect(state).not.toContain(`${path.sep}server${path.sep}`);
  });

  it("全新 state 下 KV seed 让入口放行（paused 缺键会 fail-closed 成维护中）", () => {
    const paused = localKvSeeds().find(({ key }) => key === BOT_CONFIG_KEYS.paused);
    expect(paused).toBeDefined();
    expect(resolveBotAccess(paused?.value)).toBe("ok");
  });

  it("KV seed 只写本地配置里绑定过的 namespace", () => {
    const bound = new Set(localConfig.kv_namespaces.map(({ binding }) => binding));
    for (const { binding } of localKvSeeds()) expect(bound).toContain(binding);
  });

  it("Secrets Store seed 与 wrangler.local.jsonc 声明的 secret 一一对应", () => {
    const declared = localConfig.secrets_store_secrets;
    for (const { store_id } of declared) expect(store_id).toBe(LOCAL_SECRETS_STORE_ID);
    expect(
      localSecretSeeds({})
        .map(({ name }) => name)
        .sort(),
    ).toEqual(declared.map(({ secret_name }) => secret_name).sort());
  });

  it("没给真 key：托管 provider 指本地替身，secret 用替身认得的 key", () => {
    expect(providerOverrides({}, "http://127.0.0.1:10887")).toEqual({
      DEEPSEEK_BASE_URL: "http://127.0.0.1:10887/deepseek",
      OPENROUTER_BASE_URL: "http://127.0.0.1:10887/openrouter",
    });
    const seeds = localSecretSeeds({});
    expect(seeds.find(({ name }) => name === "BOT_HOSTED_DEEPSEEK_API_KEY_LOCAL")?.value).toMatch(
      /^sk-ok-/,
    );
  });

  it("给了真 key：该 provider 不覆盖 baseURL，secret 用真 key", () => {
    const env = { BOT_HOSTED_DEEPSEEK_API_KEY: "sk-real" };
    expect(providerOverrides(env, "http://127.0.0.1:10887")).toEqual({
      OPENROUTER_BASE_URL: "http://127.0.0.1:10887/openrouter",
    });
    expect(
      localSecretSeeds(env).find(({ name }) => name === "BOT_HOSTED_DEEPSEEK_API_KEY_LOCAL")?.value,
    ).toBe("sk-real");
  });
});
