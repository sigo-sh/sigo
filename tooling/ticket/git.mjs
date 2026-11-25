// git 读写的唯一入口。命令都带显式 cwd，不依赖进程当前目录。
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";

export const MAIN_BRANCH = "main";

export function git(cwd, args, options = {}) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trimEnd();
}

function gitOk(cwd, args) {
  try {
    git(cwd, args);
    return true;
  } catch {
    return false;
  }
}

export function toplevel(cwd) {
  return realpathSync(git(cwd, ["rev-parse", "--show-toplevel"]));
}

/** 所有 worktree 共用的 git 目录（真实绝对路径，消掉 /var 与 /private/var 这类别名）。 */
export function commonDir(cwd) {
  return realpathSync(resolve(cwd, git(cwd, ["rev-parse", "--git-common-dir"])));
}

/** 主检出根目录。 */
export function mainRoot(cwd) {
  return dirname(commonDir(cwd));
}

export function currentBranch(cwd) {
  return git(cwd, ["branch", "--show-current"]);
}

/** 未提交或未跟踪（不含 ignored）的路径。用 -z 取原样路径：中文、空格不转义；重命名只取新路径。 */
export function dirtyPaths(cwd) {
  const entries = execFileSync("git", ["status", "--porcelain", "-z"], {
    cwd,
    encoding: "utf8",
  }).split("\0");
  const paths = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!entry) continue;
    paths.push(entry.slice(3));
    // 重命名 / 复制条目后面紧跟一条原路径。
    if (entry[0] === "R" || entry[0] === "C") index++;
  }
  return paths;
}

/** 报错里列路径：最多 5 条，其余计数。 */
export function listPaths(paths, limit = 5) {
  const shown = paths.slice(0, limit).join("、");
  return paths.length > limit ? `${shown} 等 ${paths.length} 个` : shown;
}

export function headSha(cwd, short = false) {
  return git(cwd, ["rev-parse", ...(short ? ["--short"] : []), "HEAD"]);
}

/** HEAD 提交的 tree。工作区干净时等于工作区内容的 tree。 */
export function headTree(cwd, ref = "HEAD") {
  return git(cwd, ["rev-parse", `${ref}^{tree}`]);
}

/** 工作区当前内容（已跟踪 + 未跟踪、不含 ignored）的 tree，不动真实索引。 */
export function workingTree(cwd) {
  const temp = mkdtempSync(join(tmpdir(), "sigo-ticket-index-"));
  const env = { ...process.env, GIT_INDEX_FILE: join(temp, "index") };
  try {
    git(cwd, ["read-tree", "HEAD"], { env });
    git(cwd, ["add", "-A"], { env });
    return git(cwd, ["write-tree"], { env });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * `main..HEAD` 里标题含任一票号的提交，新到旧。
 * @returns {{sha: string, subject: string}[]}
 */
export function ticketCommits(cwd, ids, base = MAIN_BRANCH) {
  const range = `${base}..HEAD`;
  return git(cwd, ["log", "--format=%h%x09%s", range])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha, ...subject] = line.split("\t");
      return { sha, subject: subject.join("\t") };
    })
    .filter((commit) => ids.some((id) => new RegExp(`\\b${id}\\b`).test(commit.subject)));
}

export function branchExists(cwd, branch) {
  return gitOk(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
}

export function isAncestor(cwd, ancestor, descendant) {
  return gitOk(cwd, ["merge-base", "--is-ancestor", ancestor, descendant]);
}

/** 本地分支名列表。 */
export function localBranches(cwd) {
  return git(cwd, ["for-each-ref", "--format=%(refname:short)", "refs/heads"])
    .split("\n")
    .filter(Boolean);
}

/** 检出该分支的 worktree 路径，没有则 null。 */
export function worktreeOf(cwd, branch) {
  let path = null;
  for (const line of git(cwd, ["worktree", "list", "--porcelain"]).split("\n")) {
    if (line.startsWith("worktree ")) path = realpathSync(line.slice("worktree ".length));
    if (line === `branch refs/heads/${branch}`) return path;
  }
  return null;
}
