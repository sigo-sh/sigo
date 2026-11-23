// Node 运行时闸：root package.json 的 devEngines.runtime 是仓库 Node 版本的唯一事实源——
// pnpm install 按它下载并链到 node_modules/.bin/node，pnpm 脚本与 husky hook 都走它，与本机全局 node 无关。
// .nvmrc 是它给 CI setup-node / 编辑器读的镜像，必须逐字一致（本闸校验）。
// 跑错大版本的失败都很隐蔽（如 Node 18 缺 import.meta.dirname，脚本报 path undefined），且本地与 CI 结果分叉。
// 在入口先拦，给出可操作的提示。刻意只用 Node 18 也有的 API，好让旧版本也能跑到报错这一步。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const pinned = JSON.parse(read("../package.json")).devEngines?.runtime?.version;
const nvmrc = read("../.nvmrc").trim().replace(/^v/, "");

if (!pinned || pinned !== nvmrc) {
  console.error(
    `✖ Node 版本声明不一致：package.json devEngines.runtime.version=${pinned ?? "(缺失)"}，.nvmrc=${nvmrc}。\n` +
      `  两处改成同一个精确版本后重跑 pnpm install。`,
  );
  process.exit(1);
}

const expected = pinned.split(".")[0];
const actual = process.versions.node.split(".")[0];

if (actual !== expected) {
  console.error(
    `✖ Node 版本不符：当前 v${process.versions.node}，仓库要求 v${pinned}（devEngines.runtime 托管）。\n` +
      `  跑 pnpm install 装上托管的 Node（node_modules/.bin/node），再经 pnpm 脚本或 git hook 调用；不用切本机全局 node。`,
  );
  process.exit(1);
}
