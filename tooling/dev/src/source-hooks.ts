import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

import { readWorkspacePackages, workspaceSource } from "./workspace-sources.ts";

// `node --import ./tooling/dev/src/source-hooks.ts …`：开发入口与 Companion 子进程把 `@sigo/*`
// 解析到本 worktree 的源码（见 workspace-sources.ts），由 Node 的类型擦除直接运行。
const packages = readWorkspacePackages();

registerHooks({
  resolve(specifier, context, nextResolve) {
    const source = workspaceSource(packages, specifier);
    if (source) return { url: pathToFileURL(source).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
