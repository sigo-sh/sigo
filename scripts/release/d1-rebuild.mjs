#!/usr/bin/env node
// d1-rebuild.mjs — 某网 D1 库清空后从基线重建（ADR-0318 §4.5，SIG-72）。
//
//   node scripts/release/d1-rebuild.mjs <testnet|mainnet> [--dry-run] [--confirm-wipe]
//   node scripts/release/d1-rebuild.mjs --self-test
//
// 流程：列出该网所有 apps/*/wrangler.jsonc 的 d1_databases → 逐库 DROP 全部用户表 / 视图（含 d1_migrations，
// 跳过 sqlite_* 与 _cf_* 内部表）→ `wrangler d1 migrations apply <binding> --remote` 重放迁移（此时只剩基线）。
// 🔴 清库不可逆：mainnet 必须显式 `--confirm-wipe`；testnet 直接做。`--dry-run` 只打印将执行的步骤，不碰远端。
// 只用于「没有存量用户」阶段的基线重压；有真实数据后迁移只许前进（expand / contract）。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { envArgs, main, readJsonc, requireNetwork, ROOT, selfTester, UsageError } from "./lib.mjs";
import { discoverApps, sectionOf } from "./targets.mjs";

/** 该网全部 D1 库：[{ app, binding, name, id }] */
export function databasesOf(root, network) {
  return discoverApps(root).flatMap((app) => {
    const config = readJsonc(path.join(root, "apps", app, "wrangler.jsonc"));
    const section = sectionOf(config, network);
    return (section?.d1_databases ?? []).map((db) => ({
      app,
      binding: db.binding,
      name: db.database_name,
      id: db.database_id,
    }));
  });
}

/** sqlite_master 行 → 清库 SQL。顺序无关：defer_foreign_keys 让提交时才查外键，对象都删光就不违反。 */
export function wipeSql(objects) {
  const drops = objects
    .filter((o) => !o.name.startsWith("sqlite_") && !o.name.startsWith("_cf_"))
    .filter((o) => o.type === "table" || o.type === "view")
    .map((o) => `DROP ${o.type.toUpperCase()} IF EXISTS "${o.name.replaceAll('"', '""')}";`);
  return ["PRAGMA defer_foreign_keys = on;", ...drops].join("\n");
}

function wrangler(app, network, args, root) {
  return execFileSync("pnpm", ["exec", "wrangler", ...args, ...envArgs(network)], {
    cwd: path.join(root, "apps", app),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, CI: "true" },
  });
}

function rebuild(network, { dryRun, confirmWipe }) {
  if (network === "mainnet" && !confirmWipe && !dryRun)
    throw new UsageError("mainnet 清库不可逆：须显式 --confirm-wipe（SIG-83）");
  const dbs = databasesOf(ROOT, network);
  console.log(`${network}：${dbs.length} 个 D1 库${dryRun ? "（dry-run，不碰远端）" : ""}`);
  for (const db of dbs) {
    console.log(`\n── ${db.app} ${db.binding}（${db.name}）`);
    if (dryRun) {
      console.log("  1. 列 sqlite_master → DROP 全部用户表 / 视图（含 d1_migrations）");
      console.log("  2. wrangler d1 migrations apply --remote（重放基线）");
      continue;
    }
    const listed = JSON.parse(
      wrangler(
        db.app,
        network,
        [
          "d1",
          "execute",
          db.binding,
          "--remote",
          "--json",
          "--command",
          "SELECT type, name FROM sqlite_master",
        ],
        ROOT,
      ),
    );
    const sql = wipeSql(listed[0]?.results ?? []);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "d1-wipe-")), "wipe.sql");
    fs.writeFileSync(file, sql);
    wrangler(
      db.app,
      network,
      ["d1", "execute", db.binding, "--remote", "--yes", "--file", file],
      ROOT,
    );
    console.log(`  已清空（${sql.split("\n").length - 1} 个对象）`);
    wrangler(db.app, network, ["d1", "migrations", "apply", db.binding, "--remote"], ROOT);
  }
}

function selfTest() {
  const t = selfTester("release/d1-rebuild");
  const sql = wipeSql([
    { type: "table", name: "users" },
    { type: "index", name: "idx_users" },
    { type: "table", name: "sqlite_sequence" },
    { type: "table", name: "_cf_KV" },
    { type: "table", name: "d1_migrations" },
    { type: "view", name: 'v"x' },
  ]);
  t.expect("先 defer 外键", sql.startsWith("PRAGMA defer_foreign_keys = on;"));
  t.expect("删表含 d1_migrations", sql.includes('DROP TABLE IF EXISTS "d1_migrations";'));
  t.expect("视图引号转义", sql.includes('DROP VIEW IF EXISTS "v""x";'));
  t.expect("不碰 sqlite_* / _cf_*", !sql.includes("sqlite_sequence") && !sql.includes("_cf_KV"));
  t.expect("索引随表走，不单独 DROP", !sql.includes("idx_users"));
  const dbs = databasesOf(ROOT, "testnet");
  t.expect("testnet 发现 4 个库", dbs.length === 4, String(dbs.length));
  t.expect(
    "mainnet 库名都带 mainnet，不指向 testnet",
    databasesOf(ROOT, "mainnet").every((d) => d.name.includes("mainnet")),
  );
  t.throws("非法网络拒绝", () => requireNetwork("devnet"));
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(async (argv) => {
    if (argv[0] === "--self-test") return selfTest();
    const network = requireNetwork(argv[0]);
    rebuild(network, {
      dryRun: argv.includes("--dry-run"),
      confirmWipe: argv.includes("--confirm-wipe"),
    });
  });
}
