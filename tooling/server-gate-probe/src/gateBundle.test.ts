/**
 * `/server` 门 bundle 闸（SIGLA-1651）：照 Worker 的打包条件（wrangler 同款 esbuild、`workerd` 条件）
 * 打 `src/index.ts`——它只 import perps / spot / portfolio / outcome 四道 `/server` 门——断言产物不含 react / zustand。
 *
 * `arch-headless-purity` 守 react 与 web 栈，但它按 import 图静态走、不认 zustand；zustand 是经
 * `@sigla/shared-kernel` 根 barrel 混进来的（客户端 store 有模块级副作用，esbuild 不敢剥）。
 * 这条闸看的是**真实产物**，门后哪个模块改回根 barrel 都会在这里红。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build, type Metafile } from "esbuild";
import { describe, expect, it } from "vitest";

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_DIR, "../..");

async function bundleWorker(): Promise<{ readonly code: string; readonly metafile: Metafile }> {
  const result = await build({
    entryPoints: [path.join(PACKAGE_DIR, "src/index.ts")],
    absWorkingDir: REPO_ROOT,
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    conditions: ["workerd", "worker", "browser"],
    mainFields: ["module", "main"],
    logLevel: "silent",
  });
  const output = result.outputFiles[0];
  if (output === undefined) throw new Error("esbuild 没有产物");
  return { code: output.text, metafile: result.metafile };
}

describe("三道 /server 门的 Worker bundle", () => {
  it("产物不含 react / zustand，且三道门确实打进来了（防空跑）", async () => {
    const { code, metafile } = await bundleWorker();
    const inputs = Object.keys(metafile.inputs);

    expect(inputs).toEqual(
      expect.arrayContaining([
        "contexts/perps/src/server.ts",
        "contexts/spot/src/server.ts",
        "contexts/portfolio/src/server.ts",
        "contexts/outcome/src/server.ts",
      ]),
    );
    expect(
      inputs.filter((input) => /node_modules\/(react|react-dom|zustand)\//.test(input)),
    ).toEqual([]);
    expect(code).not.toMatch(/react|zustand/i);
  });
});
