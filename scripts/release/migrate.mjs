#!/usr/bin/env node
// migrate.mjs — 发布管线里的 D1 迁移（ADR-0318 §4.1 expand / §4.5 contract）。
//
//   node scripts/release/migrate.mjs --self-test
//
// 迁移文件取自 bundle 产物（<artifact>/<app>/wrangler.jsonc + migrations_dir，被发布提交那一版，只当数据），
// 在产物的 app 目录里跑 `npx wrangler@<锁定版本> d1 migrations apply <binding> --remote --env <网>`。
// 分相（迁移文件首行 `-- phase: expand|contract`，闸见 migration-phase.mjs，ADR-0334 §3）：wrangler 一次 apply 全部待应用迁移、
// 不能按文件挑，所以分段 = apply 前把另一相的文件临时挪出 migrations_dir、apply 完（含失败）原样挪回。
// expand 在 Worker 上传前，contract 在全部 Worker + web 确认之后。暂存目录建在迁移目录内（`.phase-stash-*`，wrangler 只读
// 目录顶层的 .sql），与迁移文件同一文件系统，rename 不会 EXDEV。
//
// apply 前的历史闸（checkMigrationHistory，ADR-0364，SIG-46 review Y3 / G5），逐库读远端 migrations 表（缺省 d1_migrations）：
//   - 远端记过、本地清单里没有的迁移（旧历史，如基线重压前的 `0001_notifications`）→ 拒，先跑
//     `scripts/release/d1-rebuild.mjs <network> --confirm-wipe` 清库重建（mainnet 由大佬执行）；
//   - 待应用的 contract 编号小于待应用的 expand（同一次发布里执行顺序与文件编号相反）→ 拒，拆成两次发布。
// migrationLevels 给 Deployment payload 记每库的迁移级别（代码对应的最大编号 + 已有的 contract 编号），手动回退据此拦
// 「越过已执行的 contract 迁移」（rollback.mjs checkPastContract）。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { assertSemver, envArgs, main, readJsonc, selfTester } from "./lib.mjs";
import { checkMigration } from "./migration-phase.mjs";
import { sectionOf } from "./targets.mjs";

/**
 * @param {string} network
 * @param {Array<{ app: string, d1: Array<{ binding: string, name: string }> }>} targets
 * @param {Record<string, { wrangler: string }>} manifestApps
 */
export function migrationCommands(network, targets, manifestApps) {
  return targets.flatMap((target) =>
    target.d1.map((db) => ({
      label: `${target.app} ${db.binding}（${db.name}）`,
      app: target.app,
      binding: db.binding,
      network,
      wrangler: assertSemver(manifestApps[target.app].wrangler),
      argv: [
        "--yes",
        `wrangler@${assertSemver(manifestApps[target.app].wrangler)}`,
        "d1",
        "migrations",
        "apply",
        db.binding,
        "--remote",
        ...envArgs(network),
      ],
    })),
  );
}

const PHASE_OF = /^-- phase: (expand|contract)/;
const MIGRATION_FILE = /^(\d{4})_.+\.sql$/;

/** 一个库在 artifact app 目录里的迁移目录与迁移表名（按网选 wrangler 配置段，与 targets.mjs 同一口径）。 */
export function bindingMigrations(appDir, binding, network) {
  const section = sectionOf(readJsonc(path.join(appDir, "wrangler.jsonc")), network);
  const db = (section?.d1_databases ?? []).find((d) => d.binding === binding);
  if (!db?.migrations_dir)
    throw new Error(`${appDir}：${network} 段找不到 ${binding} 的 migrations_dir`);
  const table = db.migrations_table ?? "d1_migrations";
  if (!/^\w+$/.test(table)) throw new Error(`${binding}：migrations_table 不合法：${table}`);
  return { dir: path.resolve(appDir, db.migrations_dir), table };
}

/** 迁移目录顶层的迁移文件（按文件名排序）：`{ name, number, phase }`；phase 头缺 / 非法直接抛。 */
export function localMigrations(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((n) => MIGRATION_FILE.test(n))
    .sort()
    .map((name) => {
      const sql = fs.readFileSync(path.join(dir, name), "utf8");
      const problems = checkMigration(sql);
      if (problems.length > 0) throw new Error(`${path.join(dir, name)}：${problems.join("；")}`);
      return { name, number: Number(MIGRATION_FILE.exec(name)[1]), phase: PHASE_OF.exec(sql)[1] };
    });
}

/**
 * apply 前的历史闸（纯函数）。`applied` = 远端 migrations 表里的文件名；`local` = localMigrations。
 * @returns {string[]} 违规描述
 */
export function checkMigrationHistory({ label, network, applied, local }) {
  const errors = [];
  const names = new Set(local.map((m) => m.name));
  const unknown = applied.filter((name) => !names.has(name));
  if (unknown.length > 0)
    errors.push(
      `${label}：远端已执行、本地清单里没有的迁移 ${unknown.join(", ")}（旧历史）。先清库重建：node scripts/release/d1-rebuild.mjs ${network} --confirm-wipe`,
    );
  const done = new Set(applied);
  const pending = local.filter((m) => !done.has(m.name));
  const lastExpand = pending.filter((m) => m.phase === "expand").at(-1);
  const earlyContract = pending.find(
    (m) => m.phase === "contract" && lastExpand && m.number < lastExpand.number,
  );
  if (earlyContract)
    errors.push(
      `${label}：待应用的 contract ${earlyContract.name} 编号小于待应用的 expand ${lastExpand.name}（expand 先于全部 Worker、contract 在其后执行，同一次发布里执行顺序会与编号相反）：拆成两次发布`,
    );
  return errors;
}

/** 远端 migrations 表里的文件名；表不存在（新库）回 []。只读查询，凭据同 apply。 */
function remoteApplied(command, artifactDir, table) {
  const query = (sql) => {
    const out = execFileSync(
      "npx",
      [
        "--yes",
        `wrangler@${command.wrangler}`,
        "d1",
        "execute",
        command.binding,
        "--remote",
        "--json",
        "--command",
        sql,
        ...envArgs(command.network),
      ],
      {
        cwd: path.join(artifactDir, command.app),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
        env: { ...process.env, CI: "true" },
      },
    );
    return JSON.parse(out).flatMap((r) => r.results ?? []);
  };
  const exists = query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${table}'`);
  if (exists.length === 0) return [];
  return query(`SELECT name FROM ${table} ORDER BY id`).map((row) => String(row.name));
}

/**
 * 全部库先过历史闸，任一违规即抛（一个库都不 apply）。`readApplied` 注入便于测试。
 * @returns {Array<{ label: string, applied: string[], pending: string[] }>}
 */
export function assertMigrationHistory(
  commands,
  artifactDir,
  { readApplied = remoteApplied } = {},
) {
  const errors = [];
  const report = [];
  for (const command of commands) {
    const { dir, table } = bindingMigrations(
      path.join(artifactDir, command.app),
      command.binding,
      command.network,
    );
    const local = localMigrations(dir);
    const applied = readApplied(command, artifactDir, table);
    errors.push(...checkMigrationHistory({ ...command, applied, local }));
    const done = new Set(applied);
    report.push({
      label: command.label,
      applied,
      pending: local.filter((m) => !done.has(m.name)).map((m) => m.name),
    });
  }
  if (errors.length > 0) throw new Error(`D1 迁移历史闸：\n  - ${errors.join("\n  - ")}`);
  return report;
}

/**
 * 每库的迁移级别（记进 Deployment payload）：`code` = 本次代码随附的最大迁移编号，`contracts` = 其中 contract 迁移的编号。
 * @returns {Record<string, { code: number, contracts: number[] }>} 键 `<app>/<binding>`
 */
export function migrationLevels(commands, artifactDir) {
  return Object.fromEntries(
    commands.map((command) => {
      const { dir } = bindingMigrations(
        path.join(artifactDir, command.app),
        command.binding,
        command.network,
      );
      const local = localMigrations(dir);
      return [
        `${command.app}/${command.binding}`,
        {
          code: local.at(-1)?.number ?? 0,
          contracts: local.filter((m) => m.phase === "contract").map((m) => m.number),
        },
      ];
    }),
  );
}

/** 一个 app（artifact 里的目录）wrangler.jsonc 声明的全部 migrations_dir（顶层 + env.*），绝对路径去重。 */
export function appMigrationDirs(appDir) {
  const config = readJsonc(path.join(appDir, "wrangler.jsonc"));
  const dirs = new Set();
  for (const section of [config, ...Object.values(config.env ?? {})])
    for (const db of section.d1_databases ?? [])
      if (db.migrations_dir) dirs.add(path.resolve(appDir, db.migrations_dir));
  return [...dirs];
}

/**
 * 把 `dirs` 里不属于 `phase` 的迁移文件挪到临时目录，跑 fn，finally 全部挪回。
 * 缺 / 非法 phase 头直接抛（artifact 是数据，信任前先验；正常已被 CI 的 phase 闸拦过）。
 */
export function withOnlyPhase(dirs, phase, fn) {
  const stashes = [];
  const moved = [];
  try {
    for (const dir of dirs) {
      const migrations = localMigrations(dir).filter((m) => m.phase !== phase);
      if (migrations.length === 0) continue;
      // 同目录（同文件系统）暂存：artifact 在 $RUNNER_TEMP，os.tmpdir() 可能是另一个挂载，rename 会 EXDEV。
      const stash = fs.mkdtempSync(path.join(dir, ".phase-stash-"));
      stashes.push(stash);
      for (const { name } of migrations) {
        const file = path.join(dir, name);
        const aside = path.join(stash, name);
        fs.renameSync(file, aside);
        moved.push({ file, aside });
      }
    }
    return fn();
  } finally {
    for (const { file, aside } of moved) fs.renameSync(aside, file);
    for (const stash of stashes) fs.rmSync(stash, { recursive: true, force: true });
  }
}

/**
 * 依次 apply 指定相的迁移；任何一个库失败即抛。expand 失败到不了 Worker 上线（新代码永远晚于它依赖的 schema）；
 * contract 在 Worker 全部确认后才跑，失败不回退 Worker（新代码兼容两相，回退到旧代码反而可能撞已删的 schema）。
 */
export function applyMigrations(commands, artifactDir, phase = "expand") {
  const apps = [...new Set(commands.map((c) => c.app))];
  const run = (app) => {
    for (const command of commands.filter((c) => c.app === app)) {
      console.log(`::group::D1 ${phase} 迁移 ${command.label}`);
      execFileSync("npx", command.argv, {
        cwd: path.join(artifactDir, app),
        stdio: "inherit",
        env: { ...process.env, CI: "true" },
      });
      console.log("::endgroup::");
    }
  };
  for (const app of apps)
    withOnlyPhase(appMigrationDirs(path.join(artifactDir, app)), phase, () => run(app));
}

function selfTest() {
  const t = selfTester("release/migrate");
  const commands = migrationCommands(
    "testnet",
    [
      {
        app: "server",
        d1: [
          { binding: "USER_DB", name: "sigla-users-testnet" },
          { binding: "BILLING_DB", name: "b" },
        ],
      },
      { app: "web", d1: [] },
    ],
    { server: { wrangler: "4.148.0" }, web: { wrangler: "4.148.0" } },
  );
  t.expect("每个 D1 库一条命令", commands.length === 2);
  t.expect(
    "testnet 显式选顶层 env、--remote、钉锁定版本",
    commands[0].argv.join(" ") ===
      "--yes wrangler@4.148.0 d1 migrations apply USER_DB --remote --env ",
  );
  t.throws("wrangler 版本非 semver 拒绝（artifact 是数据）", () =>
    migrationCommands("testnet", [{ app: "x", d1: [{ binding: "A", name: "a" }] }], {
      x: { wrangler: "latest" },
    }),
  );
  t.expect(
    "mainnet 用具名 env",
    migrationCommands("mainnet", [{ app: "x", d1: [{ binding: "A", name: "a" }] }], {
      x: { wrangler: "1.2.3" },
    })[0]
      .argv.slice(-2)
      .join(" ") === "--env mainnet",
  );

  // 分相：另一相的文件在 fn 期间被挪走、之后原样挪回
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-test-"));
  try {
    fs.mkdirSync(path.join(root, "m"));
    fs.writeFileSync(path.join(root, "m/0001_a.sql"), "-- phase: expand\nCREATE TABLE a (x);\n");
    fs.writeFileSync(path.join(root, "m/0002_b.sql"), "-- phase: contract\nDROP TABLE a;\n");
    let seen = [];
    withOnlyPhase([path.join(root, "m")], "expand", () => {
      seen = fs.readdirSync(path.join(root, "m")).filter((n) => n.endsWith(".sql"));
    });
    t.expect("expand 段只看见 expand 文件", seen.join() === "0001_a.sql");
    withOnlyPhase([path.join(root, "m")], "contract", () => {
      seen = fs.readdirSync(path.join(root, "m")).filter((n) => n.endsWith(".sql"));
    });
    t.expect("contract 段只看见 contract 文件", seen.join() === "0002_b.sql");
    t.expect(
      "跑完两个文件原样都在",
      fs.readdirSync(path.join(root, "m")).sort().join() === "0001_a.sql,0002_b.sql",
    );
    t.throws("fn 抛错也挪回", () =>
      withOnlyPhase([path.join(root, "m")], "expand", () => {
        throw new Error("boom");
      }),
    );
    t.expect(
      "抛错后文件仍齐",
      fs.readdirSync(path.join(root, "m")).sort().join() === "0001_a.sql,0002_b.sql",
    );
    fs.writeFileSync(path.join(root, "m/0003_c.sql"), "CREATE TABLE c (x);\n");
    t.throws("缺 phase 头拒绝", () => withOnlyPhase([path.join(root, "m")], "expand", () => {}));
    t.expect("拒绝后文件仍齐", fs.readdirSync(path.join(root, "m")).length === 3);
    fs.rmSync(path.join(root, "m/0003_c.sql"));
    let stashDir = "";
    withOnlyPhase([path.join(root, "m")], "expand", () => {
      stashDir =
        fs.readdirSync(path.join(root, "m")).find((n) => n.startsWith(".phase-stash-")) ?? "";
    });
    t.expect("暂存目录建在迁移目录内（同文件系统）", stashDir !== "");
    t.expect(
      "跑完暂存目录清掉",
      !fs.readdirSync(path.join(root, "m")).some((n) => n.startsWith(".phase-stash-")),
    );

    // 历史闸 + 迁移级别：假 artifact（server 两个库）
    const app = path.join(root, "server");
    fs.mkdirSync(path.join(app, "mig/users"), { recursive: true });
    fs.writeFileSync(
      path.join(app, "wrangler.jsonc"),
      JSON.stringify({
        d1_databases: [{ binding: "USER_DB", migrations_dir: "mig/users" }],
        env: {
          mainnet: {
            d1_databases: [
              { binding: "USER_DB", migrations_dir: "mig/users", migrations_table: "m_t" },
            ],
          },
        },
      }),
    );
    fs.writeFileSync(
      path.join(app, "mig/users/0001_baseline.sql"),
      "-- phase: expand\nCREATE TABLE u (x);\n",
    );
    fs.writeFileSync(
      path.join(app, "mig/users/0002_drop.sql"),
      "-- phase: contract\nDROP TABLE old;\n",
    );
    fs.writeFileSync(
      path.join(app, "mig/users/0003_add.sql"),
      "-- phase: expand\nCREATE TABLE v (x);\n",
    );
    const cmd = (network) =>
      migrationCommands(network, [{ app: "server", d1: [{ binding: "USER_DB", name: "u" }] }], {
        server: { wrangler: "4.148.0" },
      });
    let seenTable = "";
    const fake = (applied) => (_command, _dir, table) => {
      seenTable = table;
      return applied;
    };
    t.expect(
      "历史闸：远端是本地前缀放行，报出待应用",
      assertMigrationHistory(cmd("testnet"), root, {
        readApplied: fake(["0001_baseline.sql", "0002_drop.sql"]),
      })[0].pending.join() === "0003_add.sql" && seenTable === "d1_migrations",
    );
    assertMigrationHistory(cmd("mainnet"), root, {
      readApplied: fake(["0001_baseline.sql", "0002_drop.sql"]),
    });
    t.expect("历史闸：按网取 migrations_table", seenTable === "m_t");
    t.throws("历史闸：远端有本地没有的旧迁移（基线重压前）拒，提示 d1-rebuild", () =>
      assertMigrationHistory(cmd("mainnet"), root, {
        readApplied: fake(["0001_notifications.sql"]),
      }),
    );
    t.expect(
      "历史闸提示文案含 d1-rebuild --confirm-wipe",
      checkMigrationHistory({
        label: "x",
        network: "mainnet",
        applied: ["0001_notifications.sql"],
        local: [],
      })[0].includes("d1-rebuild.mjs mainnet --confirm-wipe"),
    );
    t.throws("历史闸：待应用 contract 编号小于待应用 expand 拒（执行顺序与编号相反）", () =>
      assertMigrationHistory(cmd("testnet"), root, { readApplied: fake(["0001_baseline.sql"]) }),
    );
    t.expect(
      "迁移级别：code = 最大编号，contracts = contract 编号",
      JSON.stringify(migrationLevels(cmd("testnet"), root)) ===
        JSON.stringify({ "server/USER_DB": { code: 3, contracts: [2] } }),
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(async (argv) => {
    if (argv[0] === "--self-test") return selfTest();
    throw new Error("migrate.mjs 只有 --self-test；迁移由 deploy.mjs 调用");
  });
}
