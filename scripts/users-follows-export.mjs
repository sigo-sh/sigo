#!/usr/bin/env node
// 一次性：USER_DB `user_follows` → SOCIAL_DB `user_follows`，并按 SOCIAL_DB 的关注边全量重算
// `user_social_counters` 的 followers / following（SIGLA-1933，ADR-0235 决策 2）。
//
//   node scripts/users-follows-export.mjs --env testnet            dry-run：只打印行数（默认）
//   node scripts/users-follows-export.mjs --env testnet --apply    先打 SOCIAL_DB time-travel 书签，再导出 + 重算 + 对账
//   … --users-db <id> --social-db <id>                              演练：换成临时库（库 ID 覆盖 wrangler 清单）
//
// 幂等：边按 (follower_id, followee_id) INSERT OR IGNORE，重跑只补差；计数每次按边全量重算。
// --apply 对账一致后清掉源表里本次读到的行（搬走即清）：USER_DB 0009 只对空表删表，防止未导出的关注被部署门删掉。
// 任一方向有屏蔽的对跳过（SOCIAL_DB 的 `user_follows_not_blocked` 触发器也会拒）。
// 源表已删（USER_DB 0009 已 apply）时只做重算与对账。
// 🔴 USER_DB 用 time-travel 回滚会连带回滚所有用户数据——清源表前务必确认对账一致（脚本自己会先对账）。
// 🔴 mainnet 只在晋升时按 docs/runbooks/social-follows-migration.md 由大佬执行。
//
// 鉴权同 scripts/d1-pending.mjs：固定走 cf 的 `default` profile，剥掉环境里没有 D1 权限的 CLOUDFLARE_API_TOKEN。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { d1DatabasesOf } from "./d1-pending.mjs";

/** D1 单条语句最多绑定 100 个参数：每行 3 个参数 ⇒ 一条语句 33 行。 */
const ROWS_PER_STATEMENT = 33;
/** 一次 cf 调用里的语句数（一个 batch = 一个事务）。 */
const STATEMENTS_PER_BATCH = 50;
/** 删除每行 2 个参数 ⇒ 一条语句 50 行。 */
const ROWS_PER_DELETE = 50;
const PAGE = 5000;

function parseArgs(argv) {
  const args = { env: "testnet", apply: false, usersDb: null, socialDb: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") args.apply = true;
    else if (arg === "--env") args.env = argv[++i];
    else if (arg === "--users-db") args.usersDb = argv[++i];
    else if (arg === "--social-db") args.socialDb = argv[++i];
    else if (arg.startsWith("--env=")) args.env = arg.slice("--env=".length);
    else throw new Error(`未知参数 ${arg}`);
  }
  for (const [flag, value] of [
    ["--users-db", args.usersDb],
    ["--social-db", args.socialDb],
  ])
    if (value !== null && !/^[0-9a-f-]{36}$/.test(value ?? ""))
      throw new Error(`${flag} 须是 D1 库 ID（UUID）`);
  if ((args.usersDb === null) !== (args.socialDb === null))
    throw new Error("--users-db 与 --social-db 须同时给（演练不能一半连真库）");
  if (args.env !== "testnet" && args.env !== "mainnet")
    throw new Error("--env 只能是 testnet | mainnet");
  return args;
}

function cf(args) {
  const env = { ...process.env };
  delete env.CLOUDFLARE_API_TOKEN;
  const output = execFileSync("cf", [...args, "--profile", "default"], {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });
  return JSON.parse(output);
}

/** 单条查询，返回 results。 */
function query(databaseId, sql, params = []) {
  const [result] = cf(["d1", "query", databaseId, "--body", JSON.stringify({ sql, params })]);
  return result.results;
}

/** 一批语句（同一事务），返回每条的 meta.changes。 */
function batch(databaseId, statements) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "follows-export-")), "batch.json");
  fs.writeFileSync(file, JSON.stringify(statements));
  try {
    return cf(["d1", "query", databaseId, "--batch", `@${file}`]).map((r) => r.meta.changes);
  } finally {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
}

/** keyset 分页读全表的关注边。 */
function readEdges(databaseId) {
  const edges = [];
  let after = null;
  for (;;) {
    const rows = query(
      databaseId,
      after
        ? "SELECT follower_id, followee_id, created_at FROM user_follows WHERE (follower_id, followee_id) > (?, ?) ORDER BY follower_id, followee_id LIMIT ?"
        : "SELECT follower_id, followee_id, created_at FROM user_follows ORDER BY follower_id, followee_id LIMIT ?",
      after ? [after.follower_id, after.followee_id, PAGE] : [PAGE],
    );
    edges.push(...rows);
    if (rows.length < PAGE) return edges;
    after = rows.at(-1);
  }
}

function sourceEdges(databaseId) {
  const [table] = query(
    databaseId,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_follows'",
  );
  return table ? readEdges(databaseId) : null;
}

const key = (a, b) => `${a}>${b}`;

/** 计数对账：计数行与按边现算不一致的用户数（无计数行 = 0）。 */
const COUNTER_DRIFT_SQL = `SELECT COUNT(*) AS drift FROM (
  SELECT user_id, SUM(fr) AS fr, SUM(fg) AS fg FROM (
    SELECT followee_id AS user_id, 1 AS fr, 0 AS fg FROM user_follows
    UNION ALL SELECT follower_id, 0, 1 FROM user_follows
    UNION ALL SELECT user_id, 0, 0 FROM user_social_counters
  ) GROUP BY user_id
) actual
LEFT JOIN user_social_counters c ON c.user_id = actual.user_id
WHERE COALESCE(c.followers_count, 0) <> actual.fr OR COALESCE(c.following_count, 0) <> actual.fg`;

/** 按边全量重算 followers / following（groups_owned_count 不动）。 */
const RECOUNT_SQL = `INSERT INTO user_social_counters (user_id, followers_count, following_count)
SELECT user_id, SUM(fr), SUM(fg) FROM (
  SELECT followee_id AS user_id, 1 AS fr, 0 AS fg FROM user_follows
  UNION ALL SELECT follower_id, 0, 1 FROM user_follows
  UNION ALL SELECT user_id, 0, 0 FROM user_social_counters
) WHERE true GROUP BY user_id
ON CONFLICT (user_id) DO UPDATE SET
  followers_count = excluded.followers_count,
  following_count = excluded.following_count`;

const INSERT_GUARD = `NOT EXISTS (SELECT 1 FROM user_blocks b
  WHERE (b.blocker_id = v.column1 AND b.blocked_id = v.column2)
     OR (b.blocker_id = v.column2 AND b.blocked_id = v.column1))`;

function insertStatements(rows) {
  const statements = [];
  for (let start = 0; start < rows.length; start += ROWS_PER_STATEMENT) {
    const chunk = rows.slice(start, start + ROWS_PER_STATEMENT);
    statements.push({
      sql: `INSERT OR IGNORE INTO user_follows (follower_id, followee_id, created_at)
        SELECT v.column1, v.column2, v.column3 FROM (VALUES ${chunk.map(() => "(?, ?, ?)").join(", ")}) v
        WHERE ${INSERT_GUARD}`,
      params: chunk.flatMap((row) => [row.follower_id, row.followee_id, row.created_at]),
    });
  }
  return statements;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const databases = d1DatabasesOf(args.env).filter((db) => db.app === "server");
  const users = args.usersDb
    ? { name: args.usersDb, id: args.usersDb }
    : databases.find((db) => db.binding === "USER_DB");
  const social = args.socialDb
    ? { name: args.socialDb, id: args.socialDb }
    : databases.find((db) => db.binding === "SOCIAL_DB");
  if (!users || !social)
    throw new Error(
      `${args.env} 缺 USER_DB / SOCIAL_DB 绑定（apps/server/wrangler.jsonc）——mainnet 须先建库绑定`,
    );
  console.log(
    `网络 ${args.env}：源 ${users.name} → 目标 ${social.name}${args.apply ? "" : "（dry-run）"}`,
  );

  const source = sourceEdges(users.id);
  const blocks = new Set(
    query(social.id, "SELECT blocker_id, blocked_id FROM user_blocks").map((row) =>
      key(row.blocker_id, row.blocked_id),
    ),
  );
  const rows = source ?? [];
  const exportable = rows.filter(
    (row) =>
      !blocks.has(key(row.follower_id, row.followee_id)) &&
      !blocks.has(key(row.followee_id, row.follower_id)),
  );
  const skipped = rows.length - exportable.length;
  const before = new Set(readEdges(social.id).map((row) => key(row.follower_id, row.followee_id)));
  const missingBefore = exportable.filter(
    (row) => !before.has(key(row.follower_id, row.followee_id)),
  ).length;
  console.log(
    source === null
      ? "源表 user_follows 已不存在：只做计数重算与对账"
      : `源行数 ${rows.length}，屏蔽跳过 ${skipped}，应导出 ${exportable.length}，目标已有 ${before.size}，待补 ${missingBefore}`,
  );
  const [{ drift: driftBefore }] = query(social.id, COUNTER_DRIFT_SQL);
  console.log(`计数漂移用户数 ${driftBefore}`);
  if (!args.apply) return;

  const { bookmark } = cf(["d1", "time-travel", "get-bookmark", social.id]);
  console.log(
    `书签 ${bookmark}（回滚：cf d1 time-travel restore ${social.id} --bookmark ${bookmark}）`,
  );

  const statements = insertStatements(exportable);
  let inserted = 0;
  for (let start = 0; start < statements.length; start += STATEMENTS_PER_BATCH)
    inserted += batch(social.id, statements.slice(start, start + STATEMENTS_PER_BATCH)).reduce(
      (sum, changes) => sum + changes,
      0,
    );
  batch(social.id, [{ sql: RECOUNT_SQL }]);

  // 对账：源里每条非屏蔽的边都在目标；计数与按边现算一致。
  const after = new Set(readEdges(social.id).map((row) => key(row.follower_id, row.followee_id)));
  const missing = exportable.filter((row) => !after.has(key(row.follower_id, row.followee_id)));
  const [{ drift }] = query(social.id, COUNTER_DRIFT_SQL);
  console.log(
    `新插入 ${inserted}；源 ${rows.length} − 跳过 ${skipped} = ${exportable.length}，目标中已具备 ${exportable.length - missing.length}；目标总边数 ${after.size}；计数漂移 ${drift}`,
  );
  if (missing.length > 0 || drift !== 0) {
    console.error("❌ 对账不一致");
    process.exit(1);
  }
  console.log("✅ 对账一致");
  if (source === null) return;

  // 搬走即清：只删本次读到的那些行（导出的 + 屏蔽跳过的），读之后新写进源表的关注留着等下次重跑。
  // 源表清空后 USER_DB 0009 才能 apply（它对非空表拒绝删表）。
  let removed = 0;
  const deletes = [];
  for (let start = 0; start < rows.length; start += ROWS_PER_DELETE) {
    const chunk = rows.slice(start, start + ROWS_PER_DELETE);
    deletes.push({
      sql: `DELETE FROM user_follows WHERE (follower_id, followee_id) IN (VALUES ${chunk.map(() => "(?, ?)").join(", ")})`,
      params: chunk.flatMap((row) => [row.follower_id, row.followee_id]),
    });
  }
  for (let start = 0; start < deletes.length; start += STATEMENTS_PER_BATCH)
    removed += batch(users.id, deletes.slice(start, start + STATEMENTS_PER_BATCH)).reduce(
      (sum, changes) => sum + changes,
      0,
    );
  const [{ remaining }] = query(users.id, "SELECT COUNT(*) AS remaining FROM user_follows");
  console.log(
    `源表清掉 ${removed} 行，剩 ${remaining} 行${remaining === 0 ? "（可以 apply USER_DB 0009）" : "（读之后新写入的，重跑本脚本）"}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
