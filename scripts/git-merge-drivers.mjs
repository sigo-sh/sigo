#!/usr/bin/env node
// 注册仓库自带的 git 合并驱动（.gitattributes 只声明「用哪个」，驱动命令本身必须写进 git config）。
// 由 `pnpm install` 的 prepare 钩子调用；worktree 共用主仓 config，注册一次全体生效。幂等。
import { execFileSync } from "node:child_process";

const DRIVERS = {
  "lingui-po": {
    name: "Lingui .po 按词条三方合并（scripts/po-merge-driver.mjs）",
    driver: "node scripts/po-merge-driver.mjs %O %A %B %P",
  },
};

try {
  execFileSync("git", ["rev-parse", "--git-dir"], { stdio: "ignore" });
} catch {
  process.exit(0); // 不在 git 检出里（如 tarball 安装）：无事可做
}

for (const [id, { name, driver }] of Object.entries(DRIVERS)) {
  execFileSync("git", ["config", `merge.${id}.name`, name]);
  execFileSync("git", ["config", `merge.${id}.driver`, driver]);
}
