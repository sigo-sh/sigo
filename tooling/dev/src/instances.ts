import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import type { DevHome } from "./dev-core.ts";

// 运行中的 `pnpm dev` 实例登记在 `<开发目录>/instances/<pid>.json`，`pnpm dev:core status` 据此列出谁连着哪个 core。
// 实例正常退出时删掉自己的登记；被强杀留下的登记在下次列出时按进程已不在清掉。

const instanceSchema = z.object({
  pid: z.number().int().positive(),
  /** 实例名：worktree 目录名。 */
  name: z.string(),
  branch: z.string(),
  worktree: z.string(),
  /** 页面地址（不带 token）。 */
  page: z.string(),
  companionPort: z.number().int(),
  core: z.object({ kind: z.enum(["daily", "shared", "isolated", "explicit"]), socket: z.string() }),
  startedAt: z.number(),
});

export type DevInstance = z.infer<typeof instanceSchema>;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    // EPERM：进程在，只是不属于我们。
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** 登记本实例；返回撤销登记的函数。 */
export function registerInstance(home: DevHome, instance: DevInstance): () => void {
  mkdirSync(home.instances, { recursive: true, mode: 0o700 });
  const path = join(home.instances, `${instance.pid}.json`);
  // 先写临时文件再改名：并发的 status 读不到半截内容。
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(instance, null, 2), { mode: 0o600 });
  renameSync(temporary, path);
  return () => rmSync(path, { force: true });
}

/** 列出还活着的实例（按启动时间），顺手清掉进程已不在或内容坏掉的登记。 */
export function listInstances(home: DevHome): DevInstance[] {
  let names: string[];
  try {
    names = readdirSync(home.instances);
  } catch {
    // 还没有任何实例登记过。
    return [];
  }
  const instances: DevInstance[] = [];
  for (const name of names.filter((entry) => entry.endsWith(".json"))) {
    const path = join(home.instances, name);
    let parsed: ReturnType<typeof instanceSchema.safeParse> | undefined;
    try {
      parsed = instanceSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      // 读到一半或已被删掉：按坏登记处理。
      parsed = undefined;
    }
    if (parsed?.success && alive(parsed.data.pid)) instances.push(parsed.data);
    else rmSync(path, { force: true });
  }
  return instances.toSorted((a, b) => a.startedAt - b.startedAt);
}
