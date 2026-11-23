// grep 闸（SIGLA-1927）：USER_DB 头像只存 avatar_kind + avatar_key，旧头像列已随迁移基线化删除。
// 代码与迁移里都不许再出现旧列名。
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), "../../../../..");
const LEGACY_COLUMN = String.raw`\bavatar_id\b`;
const SCANNED = ["apps", "contexts", "packages", "scripts"];

/** 已跟踪文件里命中旧列名的路径；git grep 无命中时退出码为 1。 */
function trackedFilesWithLegacyColumn(): string[] {
  try {
    return execFileSync("git", ["grep", "-lP", LEGACY_COLUMN, "--", ...SCANNED], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter((file) => file.length > 0 && path.join(ROOT, file) !== SELF);
  } catch (error) {
    if ((error as { status?: number }).status === 1) return [];
    throw error;
  }
}

describe("旧头像列已删除", () => {
  // 扫全仓已跟踪文件，机器忙时会超过默认 5s。
  it("代码与迁移里没有旧列名", { timeout: 30_000 }, () => {
    expect(trackedFilesWithLegacyColumn()).toEqual([]);
  });

  it("闸本身能抓到违规写法", () => {
    const pattern = new RegExp(LEGACY_COLUMN);
    expect(pattern.test("SELECT u.avatar_id FROM users u")).toBe(true);
    expect(pattern.test("SELECT u.avatar_key FROM users u")).toBe(false);
  });
});
