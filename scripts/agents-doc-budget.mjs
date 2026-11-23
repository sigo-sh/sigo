#!/usr/bin/env node
// agents-doc-budget.mjs — AGENTS.md 体积预算闸。
//
// 背景：AGENTS.md 是常驻上下文——根文件每轮在场，壳 / 嵌套文件碰到那个目录就加载。「每票往里追加一段」
// 没有反向压力，apps/mobile/AGENTS.md 曾涨到 53k 字符、单行 8.7k 字符：注意力铺不开，真正的硬规则被事故
// 记录淹没。预算把压力机器化：超了就把细节下沉到所属模块旁的嵌套 AGENTS.md 或门文件顶部注释，原处留
// 一行规则 + 指针（碰那段代码时才加载，不占常驻上下文）。
//
// 判据（对每份 git 跟踪或未忽略的 AGENTS.md）：
//   1. 总字符数 ≤ 预算（根 ROOT_BUDGET，其余 NESTED_BUDGET；按 Unicode 码点计，不按字节）
//   2. 任一行 ≤ LINE_BUDGET 字符（表格格子 / 列表项里塞整段 = 该下沉的信号）
//   3. 相对 markdown 链接的目标存在（指针悬空 = 下沉的内容读不到）
//   4. 同目录有 `CLAUDE.md -> AGENTS.md` symlink（Claude Code 只认 CLAUDE.md）
//
// 用法：node scripts/agents-doc-budget.mjs [--self-test]
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const ROOT_BUDGET = 8000;
export const NESTED_BUDGET = 6000;
export const LINE_BUDGET = 600;

const chars = (text) => [...text].length;

/** markdown 相对链接的目标（去掉 #锚点；跳过 URL / 纯锚点 / 代码块内的示例）。 */
export function relativeLinkTargets(text) {
  const targets = [];
  const withoutFences = text.replace(/```[\s\S]*?```/g, "");
  for (const match of withoutFences.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1].split("#")[0];
    if (target === "" || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    targets.push(target);
  }
  return targets;
}

/**
 * 纯函数：给定文件清单与读盘能力，返回违规描述（空 = 绿）。
 * @param {{ files: string[], read: (file: string) => string, exists: (path: string) => boolean,
 *   claudeLinkTarget: (dir: string) => string | null }} input
 * @returns {string[]}
 */
export function findViolations({ files, read, exists, claudeLinkTarget }) {
  const violations = [];
  for (const file of files) {
    const text = read(file);
    const budget = file === "AGENTS.md" ? ROOT_BUDGET : NESTED_BUDGET;
    const total = chars(text);
    if (total > budget) violations.push(`${file}: ${total} 字符，超预算 ${budget}`);

    text.split("\n").forEach((line, index) => {
      const length = chars(line);
      if (length > LINE_BUDGET)
        violations.push(`${file}:${index + 1}: 单行 ${length} 字符，超预算 ${LINE_BUDGET}`);
    });

    const dir = dirname(file);
    for (const target of relativeLinkTargets(text)) {
      if (!exists(join(dir, target))) violations.push(`${file}: 链接目标不存在 ${target}`);
    }

    if (claudeLinkTarget(dir) !== "AGENTS.md")
      violations.push(`${file}: 同目录缺 CLAUDE.md -> AGENTS.md symlink`);
  }
  return violations;
}

const FIX_HINT = [
  "",
  "修法：把细节下沉到所属模块旁的嵌套 AGENTS.md（碰那个目录时自动加载）或门文件顶部注释，",
  "原处留一行规则 + 指针（写清触发条件）。已被 ESLint 闸覆盖的规则描述直接删——闸报红时会打印修法。",
  "新建嵌套文档记得：ln -s AGENTS.md CLAUDE.md。预算与判据见本脚本头注。",
].join("\n");

function selfTest() {
  // 恰好 n 个字符的多行文本（每行 100 字符含换行，避免顺带触发单行预算）
  const block = (n) => `${"字".repeat(99)}\n`.repeat(Math.floor(n / 100)) + "字".repeat(n % 100);
  const docs = {
    "AGENTS.md": block(ROOT_BUDGET),
    "apps/x/AGENTS.md": "[存在](./real.md) [外链](https://example.com) [锚点](#top)\n",
  };
  const world = (overrides = {}) => ({
    files: Object.keys({ ...docs, ...overrides }),
    read: (file) => ({ ...docs, ...overrides })[file],
    exists: (path) => path === "apps/x/real.md",
    claudeLinkTarget: () => "AGENTS.md",
  });
  const cases = [
    ["基线全绿（根恰在预算上）", world(), 0],
    ["根超预算", world({ "AGENTS.md": block(ROOT_BUDGET + 1) }), 1],
    // 嵌套文件用更小的预算：根预算内、嵌套预算外
    ["嵌套超预算", world({ "apps/y/AGENTS.md": block(NESTED_BUDGET + 1) }), 1],
    ["单行超预算", world({ "apps/y/AGENTS.md": "字".repeat(LINE_BUDGET + 1) }), 1],
    ["链接悬空", world({ "apps/y/AGENTS.md": "[丢了](./gone.md)" }), 1],
    ["代码块内的链接不算", world({ "apps/y/AGENTS.md": "```\n[示例](./gone.md)\n```" }), 0],
    ["缺 symlink", { ...world(), claudeLinkTarget: () => null }, 2],
    // 中文按码点计而不是按字节：6000 个汉字 = 18000 字节，必须仍在预算内
    ["按码点计", world({ "apps/y/AGENTS.md": block(NESTED_BUDGET) }), 0],
  ];
  let failed = 0;
  for (const [name, input, expected] of cases) {
    const got = findViolations(input).length;
    if (got !== expected) {
      failed += 1;
      console.error(`✗ ${name}：期望 ${expected} 条违规，实得 ${got}`);
    }
  }
  if (failed > 0) process.exit(1);
  console.log(`✓ agents-doc-budget self-test：${cases.length} 例全过`);
}

function main() {
  const files = execFileSync(
    "git",
    // 跟踪的 + 未跟踪未忽略的：新建的嵌套文档在首次提交前就受检
    ["ls-files", "--cached", "--others", "--exclude-standard", "--", "AGENTS.md", "**/AGENTS.md"],
    {
      cwd: ROOT,
      encoding: "utf8",
    },
  )
    .split("\n")
    .filter(Boolean);
  const violations = findViolations({
    files,
    read: (file) => readFileSync(join(ROOT, file), "utf8"),
    exists: (path) => existsSync(join(ROOT, path)),
    claudeLinkTarget: (dir) => {
      const link = join(ROOT, dir, "CLAUDE.md");
      return existsSync(link) && lstatSync(link).isSymbolicLink() ? readlinkSync(link) : null;
    },
  });
  if (violations.length > 0) {
    console.error(`✗ AGENTS.md 预算闸：${violations.length} 条违规\n`);
    for (const violation of violations) console.error(`  ${violation}`);
    console.error(FIX_HINT);
    process.exit(1);
  }
  console.log(`✓ AGENTS.md 预算闸：${files.length} 份全在预算内`);
}

if (process.argv.includes("--self-test")) selfTest();
else main();
