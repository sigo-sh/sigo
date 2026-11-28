import { isAbsolute } from "node:path";

// `pnpm dev` 的参数。默认连共享开发 core；`--isolated` 与 `--core` 二选一。

export type CoreChoice =
  | { kind: "shared" }
  | { kind: "isolated" }
  | { kind: "explicit"; socket: string };

export interface DevArguments {
  core: CoreChoice;
  /** 启动后是否在浏览器里打开页面。 */
  open: boolean;
  /** 同时起桌面窗口（Electron 加载本实例的 Vite，连本实例的 Companion）。 */
  desktop: boolean;
}

export const DEV_USAGE = `用法：pnpm dev [--isolated | --core <socket>] [--no-open] [--desktop]

  （默认）          连共享开发 core（会话 sigo-dev），没在跑就先起它；退出时不停它
  --isolated        本实例起一次性隔离 core，退出时停掉并删除
  --core <socket>   连指定 core（绝对路径），例如日常 core 或新版本 core
  --no-open         不自动打开浏览器
  --desktop         再起桌面窗口（pnpm dev:desktop = pnpm dev --desktop --no-open）

共享开发 core 的状态与启停：pnpm dev:core status | stop`;

export class DevUsageError extends Error {}

export function parseDevArguments(argv: readonly string[]): DevArguments {
  let core: CoreChoice = { kind: "shared" };
  let chosen = false;
  let open = true;
  let desktop = false;
  const choose = (choice: CoreChoice) => {
    if (chosen) throw new DevUsageError("--isolated 与 --core 只能选一个。");
    chosen = true;
    core = choice;
  };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    // pnpm 把 `pnpm dev -- --isolated` 里的 `--` 原样传进来。
    if (argument === "--") continue;
    if (argument === "--isolated") choose({ kind: "isolated" });
    else if (argument === "--no-open") open = false;
    else if (argument === "--desktop") desktop = true;
    else if (argument === "--core" || argument?.startsWith("--core=")) {
      const socket = argument === "--core" ? argv[++index] : argument.slice("--core=".length);
      if (!socket || !isAbsolute(socket))
        throw new DevUsageError("--core 需要 core socket 的绝对路径。");
      choose({ kind: "explicit", socket });
    } else throw new DevUsageError(`不认识的参数：${argument}`);
  }
  return { core, open, desktop };
}
