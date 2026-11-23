import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";

// 两壳会跑的结构化校验与规则编辑（SIG-210 / SIG-212）不能把自定义观察点代码检查用的 `@babel/parser` 与脚本编译器拖进壳的包
//（Metro 不 tree-shake）。这里沿相对路径追运行时 import（`import type` 编译后消失，不算），断言整条依赖链里没有它们。

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FORBIDDEN_PACKAGES = ["@babel/parser", "@babel/types"];
const FORBIDDEN_FILES = [
  "domain/script/compileScript.ts",
  "domain/structured/customObservation.ts",
];

function runtimeSpecifiers(file: string): string[] {
  const program = parse(readFileSync(file, "utf8"), {
    sourceType: "module",
    plugins: ["typescript"],
  }).program;
  return program.body.flatMap((node) => {
    if (node.type === "ImportDeclaration") {
      return node.importKind === "type" ? [] : [node.source.value];
    }
    if (
      (node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") &&
      node.source != null
    ) {
      return node.exportKind === "type" ? [] : [node.source.value];
    }
    return [];
  });
}

function resolveRelative(from: string, specifier: string): string {
  const base = resolve(dirname(from), specifier);
  const candidate = [`${base}.ts`, resolve(base, "index.ts"), base].find(
    (path) => existsSync(path) && path.endsWith(".ts"),
  );
  if (candidate === undefined) throw new Error(`cannot resolve ${specifier} from ${from}`);
  return candidate;
}

/** 从入口出发的运行时依赖：包内文件（相对 src）与外部包名。 */
function runtimeGraph(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const pending = [resolve(SRC, entry)];
  while (pending.length > 0) {
    const file = pending.pop()!;
    const relative = file.slice(SRC.length + 1);
    if (files.has(relative)) continue;
    files.add(relative);
    for (const specifier of runtimeSpecifiers(file)) {
      if (specifier.startsWith(".")) pending.push(resolveRelative(file, specifier));
      else packages.add(specifier);
    }
  }
  return { files, packages };
}

describe("两壳会跑的结构化代码不带脚本编译器", () => {
  it.each([
    "domain/structured/validateDefinitionCore.ts",
    "application/views/rule-editor/view.ts",
    "application/views/rule-editor/reducer.ts",
    "application/views/rule-editor/issues.ts",
    "headless/hooks/useRuleEditor.ts",
  ])("%s", (entry) => {
    const { files, packages } = runtimeGraph(entry);
    expect([...packages].filter((name) => FORBIDDEN_PACKAGES.includes(name))).toEqual([]);
    expect([...files].filter((file) => FORBIDDEN_FILES.includes(file))).toEqual([]);
  });

  it("服务端入口仍带自定义观察点代码检查（守卫本身能抓到）", () => {
    const { files, packages } = runtimeGraph("domain/structured/validateDefinition.ts");
    expect(packages).toContain("@babel/parser");
    expect(files).toContain("domain/structured/customObservation.ts");
  });
});
