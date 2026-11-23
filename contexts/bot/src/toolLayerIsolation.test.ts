import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// 🔒 tool 层拿不到 key 材料（ADR-0217 §3，SIGLA-1827）：沿 import 图（含 `import type`）从 tool 层的每个文件出发做传递闭包，
// 凭证信封不许可达。委托 key 托管 / attestation 签名器 / 委托用例随 HL tool 包搬进 trade-execution（SIG-87），由那边的同名闸守。
// 凭证信封随 model-access 搬出（SIG-141）：它从 `@sigla/model-access/server` 门出来，所以闭包里的**裸包导入**也要看——
// tool 层闭包不许 import 这个门。连接 secret 的信封（`sealEnvelope` 等）随 connectors 搬出（SIG-143）、下沉 `@sigla/shared-kernel/server`（与
// model-access 共用的通用密码学），connectors 自己的 tool 层同样不许碰 `ConnectionSecretRepository` / `ConnectionCredentialStore`（用例层）。

const SRC = path.dirname(fileURLToPath(import.meta.url));

/**
 * tool 层 = tool 契约 / 事实表 / 注册（domain/tools）+ tool 执行用例（application 下的各 Tool 包目录）+ 出包到 `@sigla/agent-harness` 的
 * tool 预算 / 已加载集 / `tool_search` 用例（SIG-147）。
 */
const TOOL_LAYER_DIRS = ["domain/tools", "application/web", "../../../packages/agent-harness/src"];

/** 能接触 key 材料或签名能力的包门（凭证信封在 `@sigla/model-access/server`）。 */
const KEY_PACKAGE_GATES = ["@sigla/model-access/server"];

const IMPORT_PATTERN = /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;
const PACKAGE_IMPORT_PATTERN = /(?:from|import)\s*\(?\s*["'](@sigla\/[^"']+)["']/g;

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

interface Closure {
  /** 可达文件 → 第一次被谁引入（报错时给出路径）。 */
  readonly files: Map<string, string>;
  /** 闭包里出现过的裸包导入 → 第一次出现在哪个文件。 */
  readonly packages: Map<string, string>;
}

function reachableFrom(entries: readonly string[]): Closure {
  const files = new Map<string, string>(entries.map((entry) => [entry, "(tool layer)"]));
  const packages = new Map<string, string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.shift()!;
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(PACKAGE_IMPORT_PATTERN)) {
      if (!packages.has(match[1]!)) packages.set(match[1]!, file);
    }
    for (const match of source.matchAll(IMPORT_PATTERN)) {
      const target = resolve(file, match[1]!);
      if (target === null || files.has(target)) continue;
      files.set(target, file);
      queue.push(target);
    }
  }
  return { files, packages };
}

describe("tool 层与委托 key 隔离", () => {
  it("tool 层的 import 闭包不含任何 key 托管 / 签名器的包门", () => {
    const entries = TOOL_LAYER_DIRS.flatMap((dir) => walk(path.join(SRC, dir)));
    expect(entries.length).toBeGreaterThan(10);
    const { packages } = reachableFrom(entries);
    const leaks = KEY_PACKAGE_GATES.filter((gate) => packages.has(gate)).map(
      (gate) => `${gate} ← ${path.relative(SRC, packages.get(gate)!)}`,
    );
    expect(leaks).toEqual([]);
  });

  it("探针：闭包算法能抓到真实依赖（防正则失效导致空集假绿）", () => {
    const { packages } = reachableFrom([
      path.join(SRC, "application/allowance/PlatformAllowanceService.ts"),
    ]);
    // 核心已不 import 任何能力 context（`arch:agent-layering`，SIG-234）：探针改抓它仍真实依赖的裸包导入
    expect(packages.has("@sigla/shared-kernel/server")).toBe(true);
  });
});
