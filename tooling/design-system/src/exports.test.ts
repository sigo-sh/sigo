import { createRequire } from "node:module";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  CARD_EXEMPT_MODULES,
  deriveExports,
  EXCLUDED_MODULES,
  listUikitModules,
  missingCardFiles,
  orphanCardFiles,
  ROOT_MODULE,
} from "./exports";

const require = createRequire(import.meta.url);
const UIKIT_SRC = path.dirname(require.resolve("@sigla/uikit"));

describe("window.Sigla 导出推导（ADR-0228 决策 1）", () => {
  it("uikit 每个 ui 模块与包根，除排除名单外都进导出面", async () => {
    const derived = await deriveExports(UIKIT_SRC);
    const included = new Set(derived.map((d) => d.module));
    const missing = listUikitModules(UIKIT_SRC).filter(
      (m) => !included.has(m) && !(m in EXCLUDED_MODULES),
    );
    // 无导出的模块（纯类型 / 命令式）只允许出现在排除名单里
    expect(missing).toEqual([]);
  });

  it("排除名单每条都有理由且指向存在的模块", () => {
    const modules = new Set(listUikitModules(UIKIT_SRC));
    for (const [module, reason] of Object.entries(EXCLUDED_MODULES)) {
      expect(modules.has(module), module).toBe(true);
      expect(reason.trim().length, module).toBeGreaterThan(0);
    }
  });

  it("包根的 patterns 与浮层件都在导出面上", async () => {
    const names = new Set((await deriveExports(UIKIT_SRC)).flatMap((d) => d.names));
    for (const n of ["PageHeader", "DataTable", "Dialog", "Sheet", "Drawer", "AlertDialog"]) {
      expect(names.has(n), n).toBe(true);
    }
    expect(listUikitModules(UIKIT_SRC)).toContain(ROOT_MODULE);
  });

  it("推导结果稳定（同输入两次逐字相同）", async () => {
    expect(await deriveExports(UIKIT_SRC)).toEqual(await deriveExports(UIKIT_SRC));
  });

  // 覆盖闸（ADR-0228 决策 4）：新增一个无卡导出即红。修法：写 <name>.card.tsx，或在 exports.ts 的排除 / 豁免名单加一条并写理由
  it("每个导出模块都有 .card.tsx，或在排除 / 豁免名单里", () => {
    expect(missingCardFiles(UIKIT_SRC)).toEqual([]);
  });

  it("没有孤卡（卡文件对应的模块已不存在或已被排除）", () => {
    expect(orphanCardFiles(UIKIT_SRC)).toEqual([]);
  });

  it("豁免名单每条都有理由、指向存在的模块、且不与排除名单重叠", () => {
    const modules = new Set(listUikitModules(UIKIT_SRC));
    for (const [module, reason] of Object.entries(CARD_EXEMPT_MODULES)) {
      expect(modules.has(module), module).toBe(true);
      expect(reason.trim().length, module).toBeGreaterThan(0);
      expect(module in EXCLUDED_MODULES, module).toBe(false);
    }
  });
});
