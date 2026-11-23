// Multica CLI 的共用薄封装（ADR-0309）：design-handoff.mjs、linear-to-multica.mjs、
// ticket-pipeline 的 tracker.mjs 都从这里取，不各自 execFileSync + JSON.parse。
//
//   SIGLA_PROJECT_ID          项目 Sigla 的 UUID（代码里只此一处）
//   trackerOf(<票号>)          SIG-<n> → "multica"，SIGLA-<n> → "linear"（冻结存档 / 在途流水线），其余 null
//   multicaRun(args, opts)     跑 multica，返回 stdout 原文（写命令用）
//   multicaJson(args, opts)    追加 `--output json` 并 JSON.parse（只给读命令用：
//                              `issue create --output json` 可能吐非法 JSON，建票后改用 `issue get` 取结果）
//   collectPages(fetchPage)    `issue list` 翻页：按 has_more 翻，空页却 has_more ⇒ 报错
//   listProjectIssues(cli, extra)  项目内全量 `issue list`（含 done / cancelled，2026-11-16 实测默认不过滤关闭态）
import { execFileSync } from "node:child_process";

export const SIGLA_PROJECT_ID = "9c6385d7-43e7-4e30-bf18-8f1708d3c97e";
const MAX_BUFFER = 256 * 1024 * 1024;

export function trackerOf(id) {
  if (/^SIG-\d+$/.test(id ?? "")) return "multica";
  if (/^SIGLA-\d+$/.test(id ?? "")) return "linear";
  return null;
}

export function multicaRun(args, { input, cwd } = {}) {
  return execFileSync("multica", args, { encoding: "utf8", maxBuffer: MAX_BUFFER, input, cwd });
}

export function multicaJson(args, options) {
  return JSON.parse(multicaRun([...args, "--output", "json"], options).trim());
}

/** fetchPage(offset) → { issues, has_more }；offset 每次加本页条数。 */
export function collectPages(fetchPage) {
  const all = [];
  for (;;) {
    const page = fetchPage(all.length);
    if (page.has_more && page.issues.length === 0)
      throw new Error(`issue list 在 offset ${all.length} 返回空页却说还有 has_more`);
    all.push(...page.issues);
    if (!page.has_more) return all;
  }
}

export function listProjectIssues(cli = multicaJson, extra = []) {
  return collectPages((offset) =>
    cli([
      "issue",
      "list",
      "--project",
      SIGLA_PROJECT_ID,
      "--limit",
      "100",
      "--offset",
      String(offset),
      ...extra,
    ]),
  );
}
