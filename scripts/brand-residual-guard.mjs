#!/usr/bin/env node
// brand-residual-guard.mjs — 旧品牌名残留探针（严格模式：零残留）。
//
// 决策见 docs/adr/0304-brand-rename-to-sigla.md：品牌改名后，全仓只允许改名 ADR 里
// 那一句追溯说明出现旧名，其余位置零出现，由本探针机器守门。扫**全部 git 跟踪文件的
// 内容与路径**，大小写不敏感；任一处命中即红。
//
// 例外只有三类，全部显式登记、各自指向收口的票：
//   1. ADR-0304 §4 白名单句——必须恰好一处、只允许在 ADR 文件；
//   2. `design/`（canvas 只读镜像，SIGLA-2419 在 canvas 上更名后由 design-pull 整体拉回）；
//   3. `scripts/brand-rename.mjs` 的 LEGACY_EXEMPTIONS 保留区（设计系统镜像路径与命名空间、
//      GitHub 仓库路径）——codemod 不改、本探针不算，两边共用同一份清单。
// 收口时删掉对应条目即可让本探针自动收紧，不需要基线账本。
//
// 本文件（以及 fixtures）刻意不写旧名字面量，用字符拼出——否则探针自己就成了残留。
//
// 用法：
//   node scripts/brand-residual-guard.mjs              # check（arch:audit / pre-commit lint-staged）
//   --root=<dir> 仅供 fixtures 指向临时仓库。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { LEGACY_EXEMPTIONS, WHITELIST_TEXT } from "./brand-rename.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OLD_NAME = ["b", "e", "r", "t", "h"].join("");
const ADR_REL = "docs/adr/0304-brand-rename-to-sigla.md";

/** 整目录豁免：canvas 只读镜像，随 SIGLA-2419 更名。 */
const EXEMPT_PREFIXES = [
  { prefix: "design/", reason: "canvas 只读镜像，随 canvas 更名（SIGLA-2419）" },
];

function parseArg(flag) {
  const hit = process.argv.find((arg) => arg.startsWith(`${flag}=`));
  return hit ? hit.slice(flag.length + 1) : undefined;
}

const ROOT = path.resolve(parseArg("--root") ?? DEFAULT_ROOT);

function git(args, { allowFailure = false } = {}) {
  const result = spawnSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });
  if (result.status === 0) return result.stdout;
  if (allowFailure) return null;
  throw new Error(result.stderr || `git ${args.join(" ")} 失败（exit ${result.status}）`);
}

function fail(message) {
  process.stderr.write(`❌ 旧品牌名残留探针：${message}\n`);
  process.exit(1);
}

const exemptPath = (file) => EXEMPT_PREFIXES.some(({ prefix }) => file.startsWith(prefix));

/** 白名单句：必须恰好一处，且只允许在 ADR 文件。 */
function assertWhitelistSentence() {
  const out = git(["grep", "-F", "-l", "--", WHITELIST_TEXT], { allowFailure: true }) ?? "";
  const outside = out.split("\n").filter((file) => file && file !== ADR_REL);
  if (outside.length > 0) {
    fail(
      `白名单句只允许出现在 ${ADR_REL}，却出现在：\n${outside.map((f) => `  - ${f}`).join("\n")}`,
    );
  }
  const adrPath = path.join(ROOT, ADR_REL);
  if (!fs.existsSync(adrPath)) fail(`改名 ADR 不存在：${ADR_REL}（白名单句必须恰好一处）`);
  const occurrences = fs.readFileSync(adrPath, "utf8").split(WHITELIST_TEXT).length - 1;
  if (occurrences !== 1) {
    fail(`${ADR_REL} 里的白名单句必须恰好一处，实际 ${occurrences} 处：\n  ${WHITELIST_TEXT}`);
  }
}

/** 去掉白名单句与保留区后，逐文件数剩下的旧名命中。返回 `[{ file, count, sample }]`。 */
function contentHits() {
  const out = git(["grep", "-I", "-i", "-l", "-F", "--", OLD_NAME], { allowFailure: true }) ?? "";
  const hits = [];
  for (const file of out.split("\n").filter(Boolean)) {
    if (exemptPath(file)) continue;
    let text = fs.readFileSync(path.join(ROOT, file), "utf8");
    if (file === ADR_REL) text = text.split(WHITELIST_TEXT).join("");
    for (const { pattern } of LEGACY_EXEMPTIONS) text = text.replace(pattern, "");
    const lines = text.split("\n");
    let count = 0;
    let sample = null;
    lines.forEach((line, index) => {
      const n = line.toLowerCase().split(OLD_NAME).length - 1;
      if (n > 0 && sample === null) sample = `${index + 1}: ${line.trim().slice(0, 120)}`;
      count += n;
    });
    if (count > 0) hits.push({ file, count, sample });
  }
  return hits;
}

function pathHits() {
  return git(["ls-files", "-z"])
    .split("\0")
    .filter(Boolean)
    .filter((file) => !exemptPath(file) && file.toLowerCase().includes(OLD_NAME));
}

function main() {
  assertWhitelistSentence();
  const content = contentHits();
  const paths = pathHits();
  if (content.length || paths.length) {
    const total = content.reduce((sum, hit) => sum + hit.count, 0);
    const lines = [
      ...content.slice(0, 40).map((hit) => `  ✗ ${hit.file}（${hit.count} 处）  ${hit.sample}`),
      ...(content.length > 40 ? [`  …还有 ${content.length - 40} 个文件`] : []),
      ...paths.slice(0, 20).map((file) => `  ✗ ${file}：路径名含旧名`),
      ...(paths.length > 20 ? [`  …还有 ${paths.length - 20} 个路径`] : []),
    ];
    fail(
      `发现旧名残留 ${total} 处（${content.length} 个文件）、${paths.length} 个路径：\n${lines.join("\n")}\n\n` +
        "一律写 Sigla 形态（包 scope、票号、域名、存储 key、环境变量同步用新名）；\n" +
        "未合并的旧分支先跑 `node scripts/brand-rename.mjs` 再 rebase。\n" +
        "决策见 docs/adr/0304-brand-rename-to-sigla.md。",
    );
  }
  const exemptions = [
    ...EXEMPT_PREFIXES.map(({ prefix, reason }) => `${prefix}（${reason}）`),
    ...LEGACY_EXEMPTIONS.map(({ id, reason }) => `${id}（${reason}）`),
  ];
  process.stdout.write(
    `✅ 旧名零残留：白名单句 1 处（${ADR_REL}）；豁免 ${exemptions.length} 项：${exemptions.join("、")}。\n`,
  );
}

main();
