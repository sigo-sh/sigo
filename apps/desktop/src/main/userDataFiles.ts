import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { app } from "electron";

/** userData 下的路径。`app.getPath("userData")` 在 ready 之前即可用。 */
export const userDataPath = (name: string) => join(app.getPath("userData"), name);

/**
 * userData 下一份整读整写的小文件：不存在读出 `null`；写 = 先写临时文件再 rename（原子替换），`0o600` 只许当前
 * OS 用户读写。
 */
export function userDataFile(name: string): {
  read(): string | null;
  write(contents: string): void;
} {
  const target = userDataPath(name);
  return {
    read() {
      try {
        return readFileSync(target, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    write(contents) {
      const temp = `${target}.tmp`;
      writeFileSync(temp, contents, { mode: 0o600 });
      renameSync(temp, target);
    },
  };
}

/** 追加一行到 userData 下的日志文件（`0o600`）。 */
export function appendUserDataLog(name: string, line: string): void {
  appendFileSync(userDataPath(name), `${line}\n`, { mode: 0o600 });
}
