// Gallery 覆盖面：ui 公开入口导出的每个组件都要在 Gallery 有条目，条目也不能指向不存在的组件。
// 只读源码文本比对，不渲染：渲染要原生模块，Gallery 本身在 iOS 模拟器验收（verify-mobile skill）。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const src = join(import.meta.dirname, "..", "..");

/** `export { A, B as C, type T } from "…"` 里的值导出名；`export type { … }` 整句跳过。 */
function exportedValueNames(source: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(/export\s+(type\s+)?\{([^}]*)\}/g)) {
    if (match[1] !== undefined) continue;
    for (const raw of (match[2] ?? "").split(",")) {
      const part = raw.trim();
      if (part === "" || part.startsWith("type ")) continue;
      const alias = part.split(/\s+as\s+/).at(-1);
      if (alias !== undefined) names.push(alias);
    }
  }
  return names;
}

/** 组件 = PascalCase 值导出（常量是全大写，hook / 函数是小驼峰）。 */
function componentNames(source: string): string[] {
  return exportedValueNames(source).filter((name) => /^[A-Z][a-z]/.test(name));
}

function galleryEntryNames(): string[] {
  const dir = join(src, "dev", "gallery", "entries");
  return readdirSync(dir)
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) =>
      [...readFileSync(join(dir, file), "utf8").matchAll(/\bcomponent:\s*"([A-Za-z]+)"/g)].map(
        (match) => match[1] ?? "",
      ),
    );
}

describe("mobile Gallery 覆盖面", () => {
  const exported = componentNames(readFileSync(join(src, "ui", "index.ts"), "utf8"));
  const covered = galleryEntryNames();

  it("能从 ui 入口读出组件名", () => {
    // 已知字面量：入口里确定存在的几个组件，防止解析退化成空集合而假绿。
    expect(exported).toEqual(expect.arrayContaining(["Button", "Sheet", "MessageRow", "Screen"]));
    expect(exported).not.toContain("STATUS_LABEL");
    expect(exported).not.toContain("useSheet");
  });

  it("ui 入口导出的每个组件都有 Gallery 条目", () => {
    expect(exported.filter((name) => !covered.includes(name))).toEqual([]);
  });

  it("Gallery 条目只指向入口导出的组件，且不重复", () => {
    expect(covered.filter((name) => !exported.includes(name))).toEqual([]);
    expect(covered.filter((name, index) => covered.indexOf(name) !== index)).toEqual([]);
  });
});
