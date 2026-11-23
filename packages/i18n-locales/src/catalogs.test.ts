import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { SUPPORTED_LOCALES } from "./index";

// registry ↔ 实有 catalog 的**双向**闸（ADR-0094）。
//
// registry 是「支持哪些 locale」的声明，catalog 目录是它必须对应的物理事实。两个方向都要断：
//   - registry 有、catalog 无 → 用户能切过去，但 lingui 加载不到任何 catalog；
//   - catalog 有、registry 无 → 孤儿目录，extract 不再维护它，慢慢腐烂成假译文。
// 两个壳的 catalog 保持同集也在这里钉死：任一壳漏生成，加语言的人当场看到红。
//
// 三套：源 catalog（packages/i18n-catalog，ADR-0332 唯一翻译源）+ 它按壳生成的两份运行时 catalog。
// 「包里不许再冒出 locales/ 目录」由 scripts/i18n-catalog-coverage.mjs 的孤儿检测负责。

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

/** 各套 catalog 的 `{locale}` 父目录（其下每个子目录名即一个 locale）。 */
const CATALOG_ROOTS = {
  "packages/i18n-catalog": "packages/i18n-catalog/locales",
  "apps/web": "apps/web/src/locales/lingui",
  "apps/mobile": "apps/mobile/src/platform/i18n/locales",
} as const;

function localesOnDisk(relativeRoot: string): string[] {
  return readdirSync(join(REPO_ROOT, relativeRoot), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

const expected = [...SUPPORTED_LOCALES].sort();

describe("locale registry ↔ 实有 catalog", () => {
  for (const [name, root] of Object.entries(CATALOG_ROOTS)) {
    it(`${name} 的 catalog 目录与 registry 完全一致`, () => {
      expect(localesOnDisk(root)).toEqual(expected);
    });
  }
});
