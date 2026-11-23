// 契约兼容闸的 live 套件（ADR-0319 §5，SIG-79）：旧树（线上 Deployment / 窗口内客户端版本）的契约集合 ↔ 本树的契约集合。
// 清单由 scripts/release/contract-compat.mjs 写（CONTRACT_COMPAT_MANIFEST），没有清单 = 不是闸在跑（比如 contract-kit 的常规 `vitest run`），整套跳过。
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { compatibilityProblems, type AnyDescriptor, type ContractSet } from "../compat";

interface Manifest {
  readonly root: string;
  readonly olds: ReadonlyArray<{ sha: string; labels: string[]; root: string }>;
  readonly waivers: {
    readonly removed?: ReadonlyArray<{ id: string }>;
    readonly breaks?: ReadonlyArray<{ id: string; contains?: string }>;
  };
}

const manifestPath = process.env["CONTRACT_COMPAT_MANIFEST"];
const manifest: Manifest | undefined = manifestPath
  ? (JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Manifest)
  : undefined;

function isDescriptor(value: unknown): value is AnyDescriptor {
  const kind = (value as { kind?: unknown } | null)?.kind;
  return kind === "endpoint" || kind === "rpc" || kind === "socket";
}

/**
 * 一棵树里所有 `/contract` 门（contexts/*\/package.json 的 exports["./contract"]）+ Worker 自有路由的契约（apps/*\/src/contract，
 * 如 server 的 ping）+ contract-kit 自带的探针，摊成一个集合。
 */
async function loadContractSet(root: string): Promise<ContractSet> {
  const set: Record<string, AnyDescriptor> = {};
  const add = (scope: string, exported: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(exported))
      if (isDescriptor(value)) set[`${scope}:${name}`] = value;
  };
  const contexts = path.join(root, "contexts");
  for (const dir of fs.readdirSync(contexts).sort()) {
    const pkgFile = path.join(contexts, dir, "package.json");
    if (!fs.existsSync(pkgFile)) continue;
    const gate = (
      JSON.parse(fs.readFileSync(pkgFile, "utf8")) as { exports?: Record<string, unknown> }
    ).exports?.["./contract"];
    if (typeof gate !== "string") continue;
    add(
      dir,
      (await import(/* @vite-ignore */ path.join(contexts, dir, gate))) as Record<string, unknown>,
    );
  }
  const apps = path.join(root, "apps");
  for (const dir of fs.existsSync(apps) ? fs.readdirSync(apps).sort() : []) {
    const entry = path.join(apps, dir, "src", "contract", "index.ts");
    if (!fs.existsSync(entry)) continue;
    add(`apps/${dir}`, (await import(/* @vite-ignore */ entry)) as Record<string, unknown>);
  }
  add(
    "contract-kit",
    (await import(
      /* @vite-ignore */ path.join(root, "packages", "contract-kit", "src", "index.ts")
    )) as Record<string, unknown>,
  );
  return set;
}

describe.skipIf(!manifest)("契约兼容：本提交 ↔ 线上版本", () => {
  for (const old of manifest?.olds ?? []) {
    it(`${old.sha.slice(0, 12)}（${old.labels.join(" / ")}）`, async () => {
      const [before, after] = await Promise.all([
        loadContractSet(old.root),
        loadContractSet(manifest!.root),
      ]);
      expect(Object.keys(before).length, "旧树没有任何契约描述符，比较没有意义").toBeGreaterThan(0);
      const waived = new Set(
        (manifest!.waivers.removed ?? []).map((entry) => `${entry.id}：被删除`),
      );
      const breaks = (manifest!.waivers.breaks ?? []).map((entry) => ({
        prefix: `${entry.id}：`,
        contains: entry.contains ?? "",
      }));
      const problems = compatibilityProblems(before, after).filter(
        (problem) =>
          !waived.has(problem) &&
          !breaks.some(
            (entry) => problem.startsWith(entry.prefix) && problem.includes(entry.contains),
          ),
      );
      expect(problems, `不兼容项：\n  - ${problems.join("\n  - ")}`).toEqual([]);
    });
  }
});
