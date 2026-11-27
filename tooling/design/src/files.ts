import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** 递归列出 `dir`（相对仓库根）下 `accept` 接受的文件，返回仓库相对路径；跳过 node_modules 与隐藏目录。 */
export function listFiles(root: string, dir: string, accept: (name: string) => boolean): string[] {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir)).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) return listFiles(root, path, accept);
    return accept(name) ? [path] : [];
  });
}

/** 每个 app 的 `src` 下 `accept` 接受的文件（仓库相对路径）。 */
export function listAppFiles(root: string, accept: (name: string) => boolean): string[] {
  if (!existsSync(join(root, "apps"))) return [];
  return readdirSync(join(root, "apps"), { withFileTypes: true })
    .filter((dirent) => dirent.isDirectory())
    .flatMap((dirent) => listFiles(root, join("apps", dirent.name, "src"), accept));
}
