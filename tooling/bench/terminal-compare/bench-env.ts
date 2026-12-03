// 基准脚本共享的隔离 core 封装与外部输出 schema（SIGO-318）。
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { z } from "zod";

/** `seq 1 2000000` 在 POSIX 下的确定字节数（1..9(2) + 10..99(3) + ... + 1000000..2000000(8)）。 */
export const SEQ_2M_BYTES = 14_888_897;

const hcRunResultSchema = z.object({
  address: z.string().min(1),
});

export interface IsolatedCoreContext {
  readonly hc: string;
  readonly root: string;
  readonly socket: string;
  readonly env: Record<string, string>;
}

/** 构造隔离 core 环境变量与上下文化对象，避免多处透传 (hc, env, root)。 */
export function createIsolatedCoreContext(root: string): IsolatedCoreContext {
  const hc = execFileSync("sh", ["-c", "command -v hc"], { encoding: "utf8" }).trim();
  const socket = join(root, "herdr-core", "default.sock");
  const env: Record<string, string> = {
    HOME: root,
    PATH: process.env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin",
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    HC_SOCKET: socket,
  };
  return { hc, root, socket, env };
}

/** 在指定隔离 core 上下文中执行 hc 子命令。 */
export function runHc(ctx: IsolatedCoreContext, args: readonly string[]): string {
  return execFileSync(ctx.hc, [...args], {
    env: ctx.env,
    cwd: ctx.root,
    encoding: "utf8",
    timeout: 15_000,
  });
}

/** 在隔离 core 内启动干净的 `zsh -f` 终端并返回经过校验的终端地址。 */
export function spawnCleanShell(ctx: IsolatedCoreContext, name: string): string {
  const raw = runHc(ctx, [
    "run",
    "--bg",
    "--no-parent",
    "--no-notify",
    "--name",
    name,
    "/usr/bin/env",
    "-i",
    `HOME=${ctx.root}`,
    "PATH=/usr/bin:/bin:/usr/sbin:/sbin",
    "TERM=xterm-256color",
    "/bin/zsh",
    "-f",
  ]);
  const parsed = hcRunResultSchema.safeParse(JSON.parse(raw) as unknown);
  if (!parsed.success) throw new Error(`hc run 输出缺少合法 address：${raw}`);
  return parsed.data.address;
}

/** 构造单窗格（BenchSingle）与上 4 刷屏 + 下 1 交互五窗格（BenchFive）布局文档。 */
export function buildBenchSpaces(mainAddr: string, floodAddrs: readonly string[]) {
  return [
    {
      id: "bench-single",
      name: "BenchSingle",
      folder: "",
      tabs: [
        {
          id: "single-tab",
          name: "Single",
          root: { type: "block", id: "single-pane", content: { terminal: mainAddr } },
        },
      ],
    },
    {
      id: "bench-five",
      name: "BenchFive",
      folder: "",
      tabs: [
        {
          id: "five-tab",
          name: "FivePane",
          root: {
            type: "column",
            id: "five-root",
            children: [
              {
                type: "row",
                id: "five-top",
                children: floodAddrs.map((terminal, i) => ({
                  type: "block",
                  id: `flood-pane-${i}`,
                  content: { terminal },
                })),
              },
              { type: "block", id: "five-main-pane", content: { terminal: mainAddr } },
            ],
          },
        },
      ],
    },
  ];
}
