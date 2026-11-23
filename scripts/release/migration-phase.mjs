#!/usr/bin/env node
// migration-phase.mjs — D1 迁移 phase 闸（ADR-0318 §4.5 / ADR-0334 §3，SIG-72）。
//
//   node scripts/release/migration-phase.mjs [--root <dir>]   扫 apps/*/wrangler.jsonc 声明的所有 migrations_dir
//   node scripts/release/migration-phase.mjs --self-test      红绿环
//
// 规则：每份迁移首行必须是 `-- phase: expand` 或 `-- phase: contract`；含 DROP / RENAME 的必须 contract
// （删表 / 改名要等新 Worker 上线后才安全，管线按 phase 分段 apply，ADR-0310 那类「先发代码再 apply」不再靠人记）。
// 判 DROP / RENAME 前先剥注释与字符串字面量，说明文字里的字样不算。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { main, readJsonc, ROOT, selfTester } from "./lib.mjs";

const PHASE_HEADER = /^-- phase: (expand|contract)[ \t]*$/;
const DESTRUCTIVE = /\b(DROP|RENAME)\b/i;

/** 剥 `--` 行注释、块注释与 '…' 字符串字面量。 */
export function stripSql(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/--[^\n]*/g, " ");
}

/** @returns {string[]} 该迁移文件的违规描述（空 = 合规） */
export function checkMigration(sql) {
  const firstLine = sql.split(/\r?\n/, 1)[0] ?? "";
  const match = PHASE_HEADER.exec(firstLine);
  if (!match) return ["首行必须是 `-- phase: expand` 或 `-- phase: contract`"];
  if (match[1] === "expand" && DESTRUCTIVE.test(stripSql(sql)))
    return ["含 DROP / RENAME，phase 必须是 contract"];
  return [];
}

/** 所有 app 的 wrangler.jsonc（顶层 + env.*）声明的 migrations_dir，绝对路径去重。 */
export function migrationDirs(root) {
  const appsDir = path.join(root, "apps");
  const dirs = new Set();
  for (const app of fs.readdirSync(appsDir)) {
    const file = path.join(appsDir, app, "wrangler.jsonc");
    if (!fs.existsSync(file)) continue;
    const config = readJsonc(file);
    const sections = [config, ...Object.values(config.env ?? {})];
    for (const section of sections)
      for (const db of section.d1_databases ?? [])
        if (db.migrations_dir) dirs.add(path.resolve(appsDir, app, db.migrations_dir));
  }
  return [...dirs].sort();
}

/** @returns {string[]} `<相对路径>：<违规>` */
export function checkRoot(root) {
  const problems = [];
  for (const dir of migrationDirs(root)) {
    if (!fs.existsSync(dir)) {
      problems.push(`${path.relative(root, dir)}：migrations_dir 不存在`);
      continue;
    }
    for (const name of fs.readdirSync(dir).filter((n) => /^\d{4}_.+\.sql$/.test(n))) {
      const file = path.join(dir, name);
      for (const v of checkMigration(fs.readFileSync(file, "utf8")))
        problems.push(`${path.relative(root, file)}：${v}`);
    }
  }
  return problems;
}

function selfTest() {
  const t = selfTester("release/migration-phase");
  t.expect(
    "合法 expand 绿",
    checkMigration("-- phase: expand\nCREATE TABLE a (x TEXT);\n").length === 0,
  );
  t.expect(
    "合法 contract 含 DROP 绿",
    checkMigration("-- phase: contract\nDROP TABLE a;\n").length === 0,
  );
  t.expect("缺 phase 头红", checkMigration("CREATE TABLE a (x TEXT);\n").length === 1);
  t.expect(
    "phase 头不在首行红",
    checkMigration("-- 说明\n-- phase: expand\nSELECT 1;\n").length === 1,
  );
  t.expect("phase 取值非法红", checkMigration("-- phase: both\nSELECT 1;\n").length === 1);
  t.expect("DROP 标 expand 红", checkMigration("-- phase: expand\nDROP TABLE a;\n").length === 1);
  t.expect(
    "RENAME 标 expand 红",
    checkMigration("-- phase: expand\nALTER TABLE a RENAME TO b;\n").length === 1,
  );
  t.expect(
    "注释 / 字符串里的 DROP 字样不算",
    checkMigration("-- phase: expand\n-- 之后 DROP 旧表\nINSERT INTO k VALUES ('DROP it');\n")
      .length === 0,
  );
  t.expect("CRLF 首行也认", checkMigration("-- phase: expand\r\nSELECT 1;\r\n").length === 0);

  // 目录发现：顶层与 env.* 的 migrations_dir 都扫，坏文件被点名
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "migration-phase-"));
  try {
    fs.mkdirSync(path.join(root, "apps/x/m1"), { recursive: true });
    fs.mkdirSync(path.join(root, "apps/x/m2"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "apps/x/wrangler.jsonc"),
      `{ "d1_databases": [{ "migrations_dir": "m1" }], "env": { "mainnet": { "d1_databases": [{ "migrations_dir": "m2" }] } } }`,
    );
    fs.writeFileSync(path.join(root, "apps/x/m1/0001_a.sql"), "-- phase: expand\nSELECT 1;\n");
    fs.writeFileSync(path.join(root, "apps/x/m2/0001_b.sql"), "SELECT 1;\n");
    const problems = checkRoot(root);
    t.expect(
      "env 段目录也扫、坏文件被点名",
      problems.length === 1 && problems[0].includes("m2/0001_b.sql"),
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(async (argv) => {
    if (argv[0] === "--self-test") return selfTest();
    const i = argv.indexOf("--root");
    const root = i >= 0 ? path.resolve(argv[i + 1]) : ROOT;
    const problems = checkRoot(root);
    if (problems.length > 0) throw new Error(`迁移 phase 闸红：\n  ${problems.join("\n  ")}`);
    console.log(`✓ 迁移 phase 闸：${migrationDirs(root).length} 个迁移目录全部合规`);
  });
}
