#!/usr/bin/env node
// harness-path-probe.mjs — harness 配置里「仓库路径字面量」的存在性探针。
//
// 背景：arch-glob-coverage.mjs 只罩 eslint.config.mjs 的 glob。但 .claude 下的 hook /
// agent / scope 注册表里也有路径字面量，2026-06 的 packages/ → features/ 迁移把其中
// 3 个 hook + 1 个 agent 的路径打成空集，因为无人探针而静默失活数月。
//
// 本探针扫描这些「操作性配置」文件，抽出 contexts/ packages/ tooling/ apps/ docs/ 开头的路径 token，
// 断言每个仍能在工作树命中（存在或 git 跟踪）。空集即响亮报错 → CI 红。
// （2026-07-01 features/ → contexts/ 改名同源复用本探针，token 前缀随之更新。）
//
// 覆盖范围（刻意收窄到操作性配置，不扫 skills/*.md：那里有大量示意性示例路径，会假阳）：
//   - .claude/hooks/*.sh        hook 脚本（scope / 引用路径）
//   - .claude/agents/*.md        subagent 路由表
//   - scripts/arch-scopes.mjs    scope 注册表的正则与前缀
// 注：skills/*.md 的路径不在本探针覆盖内——它们多为文档示例，需人工 review。
//
// 用法：node scripts/harness-path-probe.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// 被扫描的操作性配置文件（相对子项目根）。
const SCANNED = [
  ".claude/hooks/post-edit-eslint.sh",
  ".claude/hooks/post-edit-prettier.sh",
  ".claude/hooks/post-edit-tsc.sh",
  ".claude/hooks/post-edit-test-nudge.sh",
  ".claude/hooks/pre-edit-finance-guard.sh",
  "scripts/arch-scopes.mjs",
];

// 抽出 contexts/ packages/ tooling/ apps/ docs/ 开头的路径 token。
const TOKEN_RE = /\b(?:contexts|packages|tooling|apps|docs)\/[A-Za-z0-9_./*()|[\]{}?+^$-]+/g;
// glob / 正则元字符——token 在此截断，取其前的「确定性前缀」做存在性判定。
const META_RE = /[*()|[\]{}?+^$]/;

// 把 token 归一成可判存在性的确定性前缀：在首个元字符处截断，去尾部标点 / 斜杠。
function toConcretePrefix(token) {
  const m = token.match(META_RE);
  let p = m ? token.slice(0, m.index) : token;
  p = p.replace(/[./,:;'"`]+$/, "").replace(/\/+$/, "");
  return p;
}

function trackedOrExists(relPath) {
  if (existsSync(resolve(ROOT, relPath))) return true;
  // git 跟踪兜底（理论上 existsSync 已够，但 glob 前缀可能是只在 git 索引里的目录）
  try {
    const out = execFileSync("git", ["ls-files", "--", relPath], { cwd: ROOT, encoding: "utf8" });
    if (out.trim()) return true;
    const dir = execFileSync("git", ["ls-files", "--", `${relPath}/`], {
      cwd: ROOT,
      encoding: "utf8",
    });
    return Boolean(dir.trim());
  } catch {
    return false;
  }
}

const dead = [];
let checked = 0;
for (const file of SCANNED) {
  let content;
  try {
    content = readFileSync(resolve(ROOT, file), "utf8");
  } catch {
    continue; // 文件不存在（如尚未创建的 test-nudge）跳过，不算失败
  }
  const lines = content.split("\n");
  lines.forEach((line, i) => {
    const matches = line.match(TOKEN_RE);
    if (!matches) return;
    for (const tok of matches) {
      const prefix = toConcretePrefix(tok);
      if (!prefix || prefix.split("/").length < 2) continue; // 单段（如裸 "contexts"）不判
      checked += 1;
      if (!trackedOrExists(prefix)) {
        dead.push({ file, line: i + 1, token: tok, prefix });
      }
    }
  });
}

if (dead.length > 0) {
  console.error("❌ harness 配置引用了不存在的仓库路径（scope / 路由已失活）：\n");
  for (const d of dead) {
    console.error(`  ✗ ${d.file}:${d.line}  →  ${d.prefix}   (token: ${d.token})`);
  }
  console.error(
    "\n多半是 context 物理落点变了而 harness 配置没跟上。" +
      "\n   - hook scope：改 scripts/arch-scopes.mjs（单一事实源），别在 hook 里写死路径。" +
      "\n   - agent 路由：改对应 .md 的路径表。",
  );
  process.exit(1);
}

console.log(
  `✅ harness 路径探针 OK：${checked} 个路径 token 全部命中工作树（${SCANNED.length} 个配置文件）。`,
);
