// git 读写的唯一入口。命令都带显式 cwd，不依赖进程当前目录。
import { realpathSync } from "node:fs";
import { dirname } from "node:path";

import { commonDir, dirtyPaths, git, headTree, listPaths, workingTree } from "../check/git.mjs";

export { commonDir, dirtyPaths, git, headTree, listPaths, workingTree };

export const MAIN_BRANCH = "main";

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

/** 主检出根目录。 */
export function mainRoot(cwd) {
  return dirname(commonDir(cwd));
}

export function currentBranch(cwd) {
  return git(cwd, ["branch", "--show-current"]);
}

export function headSha(cwd, short = false) {
  return git(cwd, ["rev-parse", ...(short ? ["--short"] : []), "HEAD"]);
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
