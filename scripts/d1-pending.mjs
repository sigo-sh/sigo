#!/usr/bin/env node
// 远端 D1 待 apply 迁移：列出 / 一次 apply 某网所有 D1，薄封装 `cf d1 migrations`。
//
//   node scripts/d1-pending.mjs <testnet|mainnet>           列出每个 D1 未 apply 的迁移
//   node scripts/d1-pending.mjs <testnet|mainnet> --apply   有待 apply 的库先打 time-travel 书签再 apply
//
// 库清单来自 apps/*/wrangler.jsonc 的 d1_databases：顶层 = testnet，env.mainnet = mainnet。
// 迁移已由发布流程接管（testnet：release.yml 的 scripts/release/migrate.mjs，ADR-0318；mainnet：deploy-mainnet.yml 的
// scripts/deploy-advance.mjs migrate，手动触发），本脚本留作本地排查 / 应急补救；mainnet 动手前先问大佬。
//
// 鉴权：固定走 cf 的 `default` profile（OAuth，cf 自动刷新）。wrangler 的 OAuth 会过期、
// 环境里的 CLOUDFLARE_API_TOKEN 没有 D1 权限且会盖过 profile，这里剥掉。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseJsonc } from "./native-dependency-admissions.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

function cf(args) {
  const env = { ...process.env };
  delete env.CLOUDFLARE_API_TOKEN;
  const output = execFileSync("cf", [...args, "--profile", "default"], {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(output);
}

/**
 * 某网全部 D1（deploy-advance.mjs migrate 也用这份清单）。
 * @param {"testnet" | "mainnet"} network
 * @param {string} [root] 仓库根；deploy-advance 传被部署提交的 checkout
 */
export function d1DatabasesOf(network, root = ROOT) {
  const found = [];
  for (const app of fs.readdirSync(path.join(root, "apps")).sort()) {
    const file = path.join(root, "apps", app, "wrangler.jsonc");
    if (!fs.existsSync(file)) continue;
    const config = parseJsonc(fs.readFileSync(file, "utf8"));
    const scope = network === "testnet" ? config : config.env?.[network];
    for (const db of scope?.d1_databases ?? []) {
      found.push({
        app,
        binding: db.binding,
        name: db.database_name,
        id: db.database_id,
        dir: path.join(root, "apps", app, db.migrations_dir ?? "migrations"),
      });
    }
  }
  return found;
}

function main() {
  const [network, flag] = process.argv.slice(2);
  if (network !== "testnet" && network !== "mainnet") {
    console.error("用法：node scripts/d1-pending.mjs <testnet|mainnet> [--apply]");
    process.exit(1);
  }
  const apply = flag === "--apply";

  for (const db of d1DatabasesOf(network)) {
    const pending = cf(["d1", "migrations", "list", db.id, "--dir", db.dir]).map((m) => m.Name);
    if (pending.length === 0) {
      console.log(`${db.name}：无待 apply`);
      continue;
    }
    console.log(`${db.name}：待 apply ${pending.join(", ")}`);
    if (!apply) continue;
    const { bookmark } = cf(["d1", "time-travel", "get-bookmark", db.id]);
    console.log(
      `  书签 ${bookmark}（回滚：cf d1 time-travel restore ${db.id} --bookmark ${bookmark}）`,
    );
    for (const result of cf(["d1", "migrations", "apply", db.id, "--dir", db.dir])) {
      console.log(`  ${result.name} ${result.status}`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
