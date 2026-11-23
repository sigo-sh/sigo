#!/usr/bin/env node
/* eslint-disable no-console -- CLI 脚本需要输出生成进度 */

/**
 * Sitemap 生成器
 *
 * 用法：
 *   pnpm gen:sitemap                # 拉线上 metadata，生成 9 + 1 份 XML
 *   pnpm gen:sitemap -- --offline   # 跳过 API，直接用 pairs-snapshot.json
 *
 * 何时跑：
 *   - 新增 / 下架交易对后
 *   - 静态路由 (config.mjs 中 STATIC_ROUTES) 变更后
 *   - locale 变更后
 *
 * 不在 CI build 流程里运行；构建保持 deterministic，sitemap 跟着代码 commit。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PUBLIC_DIR, SNAPSHOT_FILE } from "./config.mjs";
import { fetchAllPairs } from "./fetch-pairs.mjs";
import { renderAll } from "./render-xml.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../../..");
const SNAPSHOT_PATH = path.join(REPO_ROOT, SNAPSHOT_FILE);
const OUTPUT_DIR = path.join(REPO_ROOT, PUBLIC_DIR);

function loadSnapshot() {
  if (!fs.existsSync(SNAPSHOT_PATH)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(SNAPSHOT_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.perpetuals) || !Array.isArray(parsed?.spot)) {
      return null;
    }
    return parsed;
  } catch (err) {
    console.warn(`无法解析 snapshot: ${err.message}`);
    return null;
  }
}

function writeSnapshot(pairs) {
  const payload = {
    updatedAt: new Date().toISOString(),
    perpetuals: pairs.perpetuals,
    spot: pairs.spot,
  };
  fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(payload, null, 2) + "\n");
}

function diffSummary(prev, next) {
  if (!prev) return "(no previous snapshot)";
  const compare = (a, b) => {
    const aSet = new Set(a || []);
    const bSet = new Set(b || []);
    const added = [...bSet].filter((x) => !aSet.has(x));
    const removed = [...aSet].filter((x) => !bSet.has(x));
    return { added, removed };
  };
  const p = compare(prev.perpetuals, next.perpetuals);
  const s = compare(prev.spot, next.spot);
  const parts = [];
  if (p.added.length) parts.push(`+perp:${p.added.join(",")}`);
  if (p.removed.length) parts.push(`-perp:${p.removed.join(",")}`);
  if (s.added.length) parts.push(`+spot:${s.added.join(",")}`);
  if (s.removed.length) parts.push(`-spot:${s.removed.join(",")}`);
  return parts.length ? parts.join(" | ") : "(no pair change)";
}

function todayInShanghai() {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(new Date());
}

async function main() {
  const args = process.argv.slice(2);
  const offline = args.includes("--offline");

  const prevSnapshot = loadSnapshot();
  let pairs;

  if (offline) {
    if (!prevSnapshot) {
      console.error("✗ --offline 模式需要 pairs-snapshot.json，但未找到");
      process.exit(1);
    }
    console.log("⚠ 离线模式：使用 pairs-snapshot.json");
    pairs = { perpetuals: prevSnapshot.perpetuals, spot: prevSnapshot.spot };
  } else {
    try {
      console.log("→ 拉取线上 metadata...");
      pairs = await fetchAllPairs();
      console.log(`  perp: ${pairs.perpetuals.length} 个 | spot: ${pairs.spot.length} 个`);
    } catch (err) {
      console.warn(`✗ API 拉取失败: ${err.message}`);
      if (!prevSnapshot) {
        console.error("✗ 且无 snapshot 可回退，终止");
        process.exit(1);
      }
      console.warn("↩ 回退到 pairs-snapshot.json");
      pairs = { perpetuals: prevSnapshot.perpetuals, spot: prevSnapshot.spot };
    }
  }

  if (!offline) {
    console.log(`Δ ${diffSummary(prevSnapshot, pairs)}`);
    writeSnapshot(pairs);
  }

  const lastmod = todayInShanghai();
  const files = renderAll(pairs, lastmod);

  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }
  for (const f of files) {
    const fp = path.join(OUTPUT_DIR, f.name);
    fs.writeFileSync(fp, f.content);
  }
  console.log(`✓ 已写入 ${files.length} 份 sitemap 到 ${PUBLIC_DIR} (lastmod=${lastmod})`);
}

main().catch((err) => {
  console.error("✗ 生成失败:", err);
  process.exit(1);
});
