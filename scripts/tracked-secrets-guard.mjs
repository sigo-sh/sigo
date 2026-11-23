#!/usr/bin/env node
// 入库闸（SIGLA-1398 包 J）：拦被跟踪的 *.har 与新增行里的字面 Bearer token。
// pre-commit 扫 staged 新增行；pre-push / CI gates 传 `--tracked` 只查被跟踪的 *.har。
import { execFileSync } from "node:child_process";

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

const tracked = process.argv.includes("--tracked");
const BEARER = /Bearer\s+[A-Za-z0-9._~+/-]{24,}=*/;
const problems = [];

for (const file of git("ls-files", "-z").split("\0").filter(Boolean)) {
  if (/\.har$/i.test(file)) problems.push(`${file}: HAR 抓包不得入库（含 Bearer / cookie）`);
}

if (!tracked) {
  let current = "";
  for (const line of git("diff", "--cached", "--unified=0", "--no-color").split("\n")) {
    if (line.startsWith("+++ ")) current = line.slice(6);
    else if (line.startsWith("+") && BEARER.test(line)) {
      problems.push(`${current}: 新增行含字面 Bearer token（值已隐藏）`);
    }
  }
}

if (problems.length > 0) {
  console.error(["[tracked-secrets-guard] 拦截：", ...problems.map((p) => `  - ${p}`)].join("\n"));
  console.error("修法：git rm --cached 移出跟踪；token 必须吊销，不要只删文件。");
  process.exit(1);
}
