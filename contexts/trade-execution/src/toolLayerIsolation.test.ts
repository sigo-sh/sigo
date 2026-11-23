import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// 🔒 tool 层拿不到委托 key 与签名器（ADR-0217 §3，SIGLA-1827）：沿 import 图（含 `import type`）从 tool 层的每个文件出发
// 做传递闭包，委托 key 托管、attestation 签名器、委托仓储与用例服务一个都不许可达。签名只在写管线执行阶段发生
//（SIGLA-1832 的执行适配器住 tool 层之外）。SIG-87 随委托 key 托管与 HL tool 包搬进 trade-execution；bot 那份只守模型凭证信封。

const SRC = path.dirname(fileURLToPath(import.meta.url));

/** tool 层 = HL tool 契约（venues/hl/tools）+ HL 读用例（venues/hl/read）。 */
const TOOL_LAYER_DIRS = ["venues/hl/tools", "venues/hl/read"];

/** 能接触 key 材料或签名能力的模块。 */
const KEY_MODULES = [
  "infrastructure/crypto/delegationKeyCustody.ts",
  "infrastructure/crypto/agentAuthorizationAttestation.ts",
  "infrastructure/sqlite/repositories/DelegationRepository.ts",
  "application/delegation/DelegationService.ts",
];

const IMPORT_PATTERN = /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "__fixtures__" ? [] : walk(full);
    return full.endsWith(".ts") && !full.endsWith(".test.ts") ? [full] : [];
  });
}

function resolve(from: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, path.join(base, "index.ts")]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // 继续试下一个
    }
  }
  return null;
}

function reachableFrom(entries: readonly string[]): Map<string, string> {
  /** 可达文件 → 第一次被谁引入（报错时给出路径）。 */
  const seen = new Map<string, string>(entries.map((entry) => [entry, "(tool layer)"]));
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const match of readFileSync(file, "utf8").matchAll(IMPORT_PATTERN)) {
      const target = resolve(file, match[1]!);
      if (target === null || seen.has(target)) continue;
      seen.set(target, file);
      queue.push(target);
    }
  }
  return seen;
}

describe("tool 层与委托 key 隔离", () => {
  it("tool 层的 import 闭包不含任何 key 托管 / 签名器模块", () => {
    const entries = TOOL_LAYER_DIRS.flatMap((dir) => walk(path.join(SRC, dir)));
    expect(entries.length).toBeGreaterThan(10);
    const reachable = reachableFrom(entries);
    const leaks = KEY_MODULES.map((module) => path.join(SRC, module))
      .filter((module) => reachable.has(module))
      .map(
        (module) => `${path.relative(SRC, module)} ← ${path.relative(SRC, reachable.get(module)!)}`,
      );
    expect(leaks).toEqual([]);
  });

  it("探针：闭包算法能抓到真实依赖（防正则失效导致空集假绿）", () => {
    const reachable = reachableFrom([
      path.join(SRC, "application/delegation/DelegationService.ts"),
    ]);
    expect(reachable.has(path.join(SRC, "infrastructure/crypto/delegationKeyCustody.ts"))).toBe(
      true,
    );
  });
});
