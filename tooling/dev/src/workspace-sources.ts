import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// 开发入口直接跑工作区源码：`@sigo/<包>/<入口>` 的 exports 指向 `./dist/<x>.js`，
// 各包的 tsdown 都按 `src/<x>.ts` 逐文件输出到 `dist/<x>.js`，这里反过来映射回源码。
// 这样改 contexts / packages 不用先 build：Companion 重启即用新代码，Vite 热更新也跟得上。

const TIERS = ["apps", "contexts", "packages"] as const;

/** 仓库根：本文件在 `tooling/dev/src/` 下。 */
export const repositoryRoot: string = resolve(import.meta.dirname, "../../..");

/** 包名 → 包目录与 exports（只收字符串形式的入口）。 */
export type WorkspacePackages = ReadonlyMap<
  string,
  { directory: string; exports: Readonly<Record<string, string>> }
>;

/** 读工作区里 `apps/*`、`contexts/*`、`packages/*` 的 package.json。 */
export function readWorkspacePackages(root: string = repositoryRoot): WorkspacePackages {
  const packages = new Map<string, { directory: string; exports: Record<string, string> }>();
  for (const tier of TIERS) {
    let names: string[];
    try {
      names = readdirSync(join(root, tier));
    } catch {
      // 目录不存在：这一层没有包。
      continue;
    }
    for (const name of names) {
      const directory = join(root, tier, name);
      const manifestPath = join(directory, "package.json");
      if (!existsSync(manifestPath)) continue;
      const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (typeof manifest !== "object" || manifest === null) continue;
      const { name: packageName, exports } = manifest as { name?: unknown; exports?: unknown };
      if (typeof packageName !== "string" || !packageName.startsWith("@sigo/")) continue;
      const entries: Record<string, string> = {};
      if (typeof exports === "object" && exports !== null)
        for (const [key, value] of Object.entries(exports))
          if (typeof value === "string") entries[key] = value;
      packages.set(packageName, { directory, exports: entries });
    }
  }
  return packages;
}

const specifierPattern = /^(@sigo\/[^/]+)(\/.+)?$/;
const distEntry = /^\.\/dist\/(.+)\.js$/;

/**
 * `@sigo/<包>[/<入口>]` 对应的源码文件绝对路径；入口不是 `./dist/*.js`（如 `@sigo/web/assets`、
 * css）或源码文件不存在时返回 undefined，调用方按常规解析。
 */
export function workspaceSource(
  packages: WorkspacePackages,
  specifier: string,
): string | undefined {
  const match = specifierPattern.exec(specifier);
  if (!match) return undefined;
  const [, name = "", subpath] = match;
  const entry = packages.get(name);
  const target = entry?.exports[subpath ? `.${subpath}` : "."];
  const dist = target && distEntry.exec(target);
  if (!entry || !dist) return undefined;
  const source = join(entry.directory, "src", `${dist[1]}.ts`);
  return existsSync(source) ? source : undefined;
}
