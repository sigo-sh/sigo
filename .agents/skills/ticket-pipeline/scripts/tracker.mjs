// Multica 只读调用的唯一入口；其余脚本只吃这里吐出的 JSON。写操作不在脚本里做。
import { execFileSync } from "node:child_process";

function multica(args) {
  const out = execFileSync("multica", [...args, "--output", "json"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out);
}

/** `{stages:[{stage, issues}], unstaged}`，原样返回 tracker 形状。 */
export function readChildren(parent) {
  return multica(["issue", "children", parent]);
}

export function readIssue(id) {
  return multica(["issue", "get", id]);
}

/** 评论数组；兼容数组或 `{comments}` 两种外形。 */
export function readComments(id) {
  const data = multica(["issue", "comment", "list", id, "--compact"]);
  return Array.isArray(data) ? data : (data.comments ?? []);
}
