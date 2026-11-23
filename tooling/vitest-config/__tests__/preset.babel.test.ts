/**
 * babel pass 按内容过滤（ADR-0316 §1）：既无 lingui macro 也无组件 / hook 的模块不进 babel。
 *
 * 两层过滤都要验：
 * 1. transform hook filter（configResolved 后算出，vite 只把命中的模块交给插件）——lingui 插件
 *    若裸放 `plugins`，filter 缺 `code`，退化成每个模块都过 babel；
 * 2. 按环境的 preset 筛选——React Compiler preset 只在 client consumer（jsdom）生效，node
 *    project 只剩 lingui preset，未 import macro 的模块在 handler 里空跑返回、不做 babel 变换。
 */
import { describe, expect, it } from "vitest";
import type { Plugin } from "vitest/config";

import { createVitestConfig } from "../index.mjs";

type TransformResult = { code?: string } | undefined;
type BabelPlugin = Plugin & {
  configResolved: (config: unknown) => void;
  applyToEnvironment: (env: EnvLike) => boolean;
  transform: {
    filter?: { code?: RegExp[] };
    handler: (this: unknown, code: string, id: string) => Promise<TransformResult>;
  };
};
type EnvLike = { name: string; config: { consumer: "client" | "server" } };

const NODE_ENV: EnvLike = { name: "ssr", config: { consumer: "server" } };
const DOM_ENV: EnvLike = { name: "client", config: { consumer: "client" } };

async function resolvedBabelPlugin(): Promise<BabelPlugin> {
  const config = await createVitestConfig();
  const plugin = (config.plugins ?? [])
    .flat()
    .find(
      (p: unknown): p is BabelPlugin => (p as Plugin | null)?.name === "@rolldown/plugin-babel",
    );
  if (!plugin) throw new Error("预设缺 @rolldown/plugin-babel");
  plugin.configResolved({});
  return plugin;
}

/** 模拟 vite：先过 hook filter，再按环境调 handler；filter 不中 = 插件根本不被调用。 */
async function transformIn(env: EnvLike, code: string): Promise<TransformResult> {
  const plugin = await resolvedBabelPlugin();
  if (!plugin.applyToEnvironment(env)) return undefined;
  const codeFilter = plugin.transform.filter?.code ?? [];
  if (codeFilter.length > 0 && !codeFilter.some((re) => re.test(code))) return undefined;
  const ctx = {
    environment: { name: env.name },
    error: (e: { message: string }) => {
      throw new Error(e.message);
    },
  };
  return plugin.transform.handler.call(ctx, code, "/virtual/sample.ts");
}

const PURE_MODULE = "export const double = (n: number): number => n * 2;\n";
// 驼峰方法调用会命中 React Compiler 那条宽松正则（`toLowerCase(`），node 下仍不该被变换。
const CAMEL_CALL_MODULE = "export const toKey = (coin: string): string => coin.toLowerCase();\n";
const MACRO_MODULE =
  'import { t } from "@lingui/core/macro";\nexport const label = () => t`Close`;\n';

describe("babel pass 内容过滤", () => {
  it("transform hook filter 带 code 过滤（未退化成全量 babel）", async () => {
    const plugin = await resolvedBabelPlugin();
    expect(plugin.transform.filter?.code?.length).toBeGreaterThan(0);
  });

  it("纯 TS 模块两个环境都不进 babel", async () => {
    expect(await transformIn(NODE_ENV, PURE_MODULE)).toBeUndefined();
    expect(await transformIn(DOM_ENV, PURE_MODULE)).toBeUndefined();
  });

  it("node 环境：无 macro 的模块即便命中 Compiler 正则也不做 babel 变换", async () => {
    expect(await transformIn(NODE_ENV, CAMEL_CALL_MODULE)).toBeUndefined();
  });

  it("import 了 lingui macro 的模块在两个环境都被展开", async () => {
    for (const env of [NODE_ENV, DOM_ENV]) {
      const out = await transformIn(env, MACRO_MODULE);
      expect(out?.code).toBeDefined();
      expect(out?.code).not.toContain("@lingui/core/macro");
    }
  });
});
