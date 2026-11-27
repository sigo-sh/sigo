// Multica 读写的唯一入口。写操作一律带 --no-start（不再触发 agent 运行），正文走 stdin（不受 --*-file 的目录限制）。
// dryRun 时写操作只把命令打到 stderr，读操作照常执行。测试注入 run 替身，不碰真实票。
import { execFileSync } from "node:child_process";
import process from "node:process";

/** @typedef {(args: string[], input?: string) => string} Run */

const WORKSPACE_SLUG = "sigo";

/**
 * 本机 multica 的默认工作区不一定是 Sigo（可能是 Sigla 等），子票读写会报「not found」。
 * 没设 MULTICA_WORKSPACE_ID 时按 slug 解析一次；已设就尊重调用方。
 * @param {NodeJS.ProcessEnv} env
 * @param {() => {id: string, slug: string}[]} list `multica workspace list` 的结果
 */
export function workspaceEnv(env, list) {
  if (env.MULTICA_WORKSPACE_ID) return env;
  const workspace = list().find((item) => item.slug === WORKSPACE_SLUG);
  if (!workspace) throw new Error(`multica 账号下没有 slug 为 ${WORKSPACE_SLUG} 的工作区`);
  return { ...env, MULTICA_WORKSPACE_ID: workspace.id };
}

/** @type {NodeJS.ProcessEnv | undefined} */
let resolvedEnv;

function multicaEnv() {
  resolvedEnv ??= workspaceEnv(process.env, () =>
    JSON.parse(
      execFileSync("multica", ["workspace", "list", "--output", "json"], { encoding: "utf8" }),
    ),
  );
  return resolvedEnv;
}

/** @type {Run} */
function runMultica(args, input) {
  return execFileSync("multica", args, {
    encoding: "utf8",
    env: multicaEnv(),
    input,
    maxBuffer: 64 * 1024 * 1024,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
}

/**
 * @param {{run?: Run, dryRun?: boolean, log?: (line: string) => void}} [options]
 */
export function createTracker({
  run = runMultica,
  dryRun = false,
  log = (line) => process.stderr.write(`${line}\n`),
} = {}) {
  const read = (args) => JSON.parse(run([...args, "--output", "json"]));
  const write = (args, input) => {
    if (dryRun) {
      log(
        `[dry-run] multica ${args.join(" ")}${input === undefined ? "" : `  <<stdin ${input.length} 字符>>`}`,
      );
      return;
    }
    run(args, input);
  };

  return {
    dryRun,
    /** 票详情；id 可以是 SIGO-<n> 或 UUID。 */
    get: (id) => read(["issue", "get", id]),
    /** `{stages:[{stage, issues}], unstaged}`，原样返回 tracker 形状。 */
    children: (id) => read(["issue", "children", id]),
    /** 评论数组；兼容数组或 `{comments}` 两种外形。 */
    comments: (id) => {
      const data = read(["issue", "comment", "list", id, "--compact"]);
      return Array.isArray(data) ? data : (data.comments ?? []);
    },
    setStatus: (id, status) => write(["issue", "status", id, status, "--no-start"]),
    setDescription: (id, description) =>
      write(["issue", "update", id, "--description-stdin", "--no-start"], description),
    addComment: (id, content) => write(["issue", "comment", "add", id, "--content-stdin"], content),
  };
}

/** 父票号；没有父票为 null。 */
export function parentOf(tracker, issue) {
  return issue.parent_issue_id ? tracker.get(issue.parent_issue_id).identifier : null;
}

/** 父票下全部子票（扁平）。 */
export function childrenOf(tracker, id) {
  const data = tracker.children(id);
  return [...(data.stages ?? []).flatMap((group) => group.issues), ...(data.unstaged ?? [])];
}
