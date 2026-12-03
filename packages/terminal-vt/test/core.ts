// 真实隔离 core：临时 HOME / XDG、显式 HC_SOCKET，结束时停掉本次 core 并删目录（docs/agents/acceptance.md）。
// 只在设了 SIGO_TEST_HC 时使用。
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

const readSchema = z.object({ complete: z.boolean(), text: z.string() });
const getSchema = z.object({ cols: z.number().int(), rows: z.number().int() });

export interface CoreRead {
  readonly cols: number;
  readonly rows: number;
  readonly text: string;
  /** core 是否给全了要的历史行；为假时 core 自己的历史上限更小，只给了它留着的那些。 */
  readonly complete: boolean;
  readonly version: string;
}

/**
 * 把 `bytes` 原样灌进隔离 core 的一个终端（`stty raw` 关掉输出加工，PTY 不改写换行），等画面稳定后用
 * `hc read --lines` 读出屏幕与历史的文字。
 */
export function readThroughCore(hc: string, bytes: Uint8Array, historyLines: number): CoreRead {
  // socket 路径有长度上限，放 /tmp 而不是更深的临时目录。
  const root = mkdtempSync("/tmp/sigo-vt-core.");
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    HC_SESSION: `sigo-vt-${process.pid}`,
    HC_SOCKET: join(root, "core.sock"),
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  const run = (...args: string[]) => execFileSync(hc, args, { env, encoding: "utf8", cwd: root });
  try {
    const version = run("--version").trim();
    run("server", "start");
    const file = join(root, "stream.bin");
    writeFileSync(file, bytes);
    run(
      "run",
      "--bg",
      "--no-parent",
      "--no-notify",
      "--name",
      "feed",
      "sh",
      "-c",
      `stty raw -echo; cat '${file}'; exec sleep 600`,
    );
    const size = getSchema.parse(JSON.parse(run("get", "feed", "--json")));
    let previous = "";
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const read = readSchema.parse(
        JSON.parse(run("read", "feed", "--json", "--lines", String(historyLines))),
      );
      if (read.text === previous && read.text !== "")
        return { ...size, text: read.text, complete: read.complete, version };
      previous = read.text;
      execFileSync("sleep", ["0.2"]);
    }
    throw new Error("core 画面一直没稳定下来");
  } finally {
    try {
      run("server", "stop");
    } catch {
      // core 已经退出时 stop 会失败，无需处理。
    }
    rmSync(root, { recursive: true, force: true });
  }
}
