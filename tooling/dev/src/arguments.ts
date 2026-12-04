import { isAbsolute } from "node:path";

// `pnpm dev` 的参数。默认连日常 core，看真实终端数据；`--dev-core`、`--isolated` 与 `--core` 三选一。

export type CoreChoice =
  | { kind: "daily" }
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

export const DEV_USAGE = `Usage: pnpm dev [--dev-core | --isolated | --core <socket>] [--no-open] [--desktop]

  (default)         Connect to the daily core (herdr-core default session) for real terminals; neither started nor stopped
  --dev-core        Connect to the shared dev core (session sigo-dev), starting it if needed; kept running on exit
  --isolated        Start a disposable isolated core for this instance and remove it on exit
  --core <socket>   Connect to an explicit core socket (absolute path), e.g. another session or newer core
  --no-open         Do not open the browser automatically
  --desktop         Also launch the desktop window (pnpm dev:desktop = pnpm dev --desktop --no-open)

Shared dev core status and lifecycle: pnpm dev:core status | stop`;

export class DevUsageError extends Error {}

export function parseDevArguments(argv: readonly string[]): DevArguments {
  let core: CoreChoice = { kind: "daily" };
  let chosen = false;
  let open = true;
  let desktop = false;
  const choose = (choice: CoreChoice) => {
    if (chosen)
      throw new DevUsageError("Only one of --dev-core, --isolated, or --core may be specified.");
    chosen = true;
    core = choice;
  };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    // pnpm 把 `pnpm dev -- --isolated` 里的 `--` 原样传进来。
    if (argument === "--") continue;
    if (argument === "--dev-core") choose({ kind: "shared" });
    else if (argument === "--isolated") choose({ kind: "isolated" });
    else if (argument === "--no-open") open = false;
    else if (argument === "--desktop") desktop = true;
    else if (argument === "--core" || argument?.startsWith("--core=")) {
      const socket = argument === "--core" ? argv[++index] : argument.slice("--core=".length);
      if (!socket || !isAbsolute(socket))
        throw new DevUsageError("--core requires an absolute path to the core socket.");
      choose({ kind: "explicit", socket });
    } else throw new DevUsageError(`Unknown argument: ${argument}`);
  }
  return { core, open, desktop };
}
