#!/usr/bin/env node
// targets.mjs — 发布目标自动发现（ADR-0318 §2）。
//
//   node scripts/release/targets.mjs --network <testnet|mainnet> [--root <dir>]   打印该网目标、跳过项与依赖边
//   node scripts/release/targets.mjs --self-test                                 红绿环（CI fixtures 自动发现）
//
// 发现集 = `apps/*/wrangler.jsonc`（`wrangler.local.jsonc` 是本地 / 测试配置，不算）。每个文件即一个目标，新增 Worker
// 不改管线即纳入。例外只写在仓库根 `release.targets.json`：
//   - skip：`{ app, network, reason }`，reason 必填；
//   - probes：每个上线目标在该网的确认探针（ADR-0318 §4.2 `/version` 回 `{ ok, versionId, release }`；
//     web 是静态 `version.json` 回 `{ ok, release }`）。上线目标缺探针 = 红（新 Worker 上线前须先有 `/version`）。
//   - cycleAllowlist：见 order.mjs。
// 目标的 services 绑定按 Worker 名映射回 app，构成调用依赖边（调用方 → 被调方），供 order.mjs 排序。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { argOf, main, NETWORKS, readJsonc, requireNetwork, ROOT, selfTester } from "./lib.mjs";

export const TARGETS_FILE = "release.targets.json";

/** 发现 `<root>/apps/<app>/wrangler.jsonc`，按 app 名排序。 */
export function discoverApps(root) {
  const appsDir = path.join(root, "apps");
  return fs
    .readdirSync(appsDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && fs.existsSync(path.join(appsDir, entry.name, "wrangler.jsonc")),
    )
    .map((entry) => entry.name)
    .sort();
}

/** 该网对应的配置段：testnet = 顶层，mainnet = `env.mainnet`（具名 env 不继承 bindings，必须整段声明）。 */
export function sectionOf(config, network) {
  if (network === "testnet") return config;
  const section = config.env?.mainnet;
  if (!section) return null;
  return { ...section, name: section.name ?? config.name };
}

/** 配置里引用、部署时要随 wrangler.jsonc 一起带走的相对路径（静态资源、容器 Dockerfile 目录、D1 迁移目录）。 */
export function extrasOf(section) {
  const extras = new Set();
  if (section.assets?.directory) extras.add(section.assets.directory);
  for (const container of section.containers ?? []) {
    for (const image of Object.values(container.images ?? {})) {
      if (image?.dockerfile) extras.add(path.posix.dirname(image.dockerfile));
    }
    if (typeof container.image === "string" && /\/Dockerfile$|^\.\.?\//.test(container.image)) {
      extras.add(path.posix.dirname(container.image));
    }
  }
  for (const db of section.d1_databases ?? []) {
    if (db.migrations_dir) extras.add(db.migrations_dir);
  }
  return [...extras].map((rel) => path.posix.normalize(rel)).sort();
}

/**
 * 纯函数：从各 app 的 wrangler 配置 + release.targets.json 解出该网的目标。
 * @param {{ configs: Record<string, any>, spec: any, network: "testnet" | "mainnet" }} input
 * @returns {{ targets: Array<{ app: string, worker: string, calls: string[], probe: string, extras: string[], d1: Array<{ binding: string, name: string }>, frontend: boolean }>, skipped: Array<{ app: string, reason: string }>, errors: string[] }}
 */
export function resolveTargets({ configs, spec, network }) {
  const errors = [];
  const skipped = [];
  const skipRows = spec.skip ?? [];
  for (const row of skipRows) {
    if (!NETWORKS.includes(row.network))
      errors.push(`skip ${row.app}：network 须为 testnet | mainnet`);
    if (typeof row.reason !== "string" || row.reason.trim() === "") {
      errors.push(
        `skip ${row.app}/${row.network} 没写理由（release.targets.json 的 skip 必带 reason）`,
      );
    }
    if (!(row.app in configs))
      errors.push(`skip 了不存在的 app：${row.app}（发现集里没有 apps/${row.app}/wrangler.jsonc）`);
  }
  const skipOf = (app) => skipRows.find((row) => row.app === app && row.network === network);

  const live = [];
  for (const app of Object.keys(configs).sort()) {
    const skip = skipOf(app);
    if (skip) {
      skipped.push({ app, reason: skip.reason });
      continue;
    }
    const section = sectionOf(configs[app], network);
    if (!section) {
      errors.push(
        `${app}：wrangler.jsonc 没有 ${network} 的配置段（env.mainnet），又没在 release.targets.json 里 skip`,
      );
      continue;
    }
    if (!section.name) errors.push(`${app}：${network} 配置段没有 name`);
    const probe = spec.probes?.[app]?.[network];
    if (typeof probe !== "string" || !probe.startsWith("https://")) {
      errors.push(
        `${app}：${network} 缺确认探针（release.targets.json probes.${app}.${network}，ADR-0318 §4.2）`,
      );
    }
    live.push({ app, section, probe });
  }
  for (const app of Object.keys(spec.probes ?? {})) {
    if (!(app in configs)) errors.push(`probes 里有不存在的 app：${app}`);
  }

  const appByWorker = new Map(live.map(({ app, section }) => [section.name, app]));
  const targets = live.map(({ app, section, probe }) => ({
    app,
    worker: section.name,
    calls: [
      ...new Set(
        (section.services ?? [])
          .map((service) => appByWorker.get(service.service))
          .filter((callee) => callee !== undefined && callee !== app),
      ),
    ].sort(),
    probe,
    extras: extrasOf(section),
    d1: (section.d1_databases ?? [])
      .filter((db) => db.migrations_dir)
      .map((db) => ({ binding: db.binding, name: db.database_name })),
    // 带静态资源的是前端壳：纯 HTTP 调后端、不走 service binding，排在全部后端之后（ADR-0318 §4.4）。
    frontend: Boolean(section.assets?.directory),
  }));
  return { targets, skipped, errors };
}

/** IO：读 `<root>` 下的发现集与 release.targets.json。`specRoot` 可与 `root` 不同（受信清单 vs 被发布提交的配置）。 */
export function loadTargets(network, { root = ROOT, specRoot = ROOT, apps } = {}) {
  const names = apps ?? discoverApps(root);
  const configs = Object.fromEntries(
    names.map((app) => [app, readJsonc(path.join(root, "apps", app, "wrangler.jsonc"))]),
  );
  const spec = JSON.parse(fs.readFileSync(path.join(specRoot, TARGETS_FILE), "utf8"));
  return { ...resolveTargets({ configs, spec, network }), spec };
}

function cli(argv) {
  if (argv[0] === "--self-test") return selfTest();
  const network = requireNetwork(argOf(argv, "--network"));
  const root = argOf(argv, "--root") ? path.resolve(argOf(argv, "--root")) : ROOT;
  const { targets, skipped, errors } = loadTargets(network, { root });
  for (const t of targets) {
    console.log(
      `${t.app.padEnd(12)} ${t.worker.padEnd(26)} calls=[${t.calls.join(",")}] extras=[${t.extras.join(",")}]`,
    );
  }
  for (const s of skipped) console.log(`${s.app.padEnd(12)} skip：${s.reason}`);
  if (errors.length > 0) throw new Error(`targets 闸：\n  - ${errors.join("\n  - ")}`);
}

// ── 红绿环 ──────────────────────────────────────────────────────────────

function selfTest() {
  const t = selfTester("release/targets");
  const spec = (over = {}) => ({
    skip: [],
    probes: { api: { testnet: "https://a/version" }, front: { testnet: "https://f/version.json" } },
    ...over,
  });
  const configs = {
    api: {
      name: "api-testnet",
      services: [{ binding: "X", service: "front-testnet" }],
      d1_databases: [{ binding: "DB", database_name: "db-t", migrations_dir: "migrations" }],
    },
    front: { name: "front-testnet", assets: { directory: "./dist/client" } },
  };

  const ok = resolveTargets({ configs, spec: spec(), network: "testnet" });
  t.expect("两个目标、无错", ok.errors.length === 0 && ok.targets.length === 2);
  t.expect(
    "services 按 Worker 名映射回 app",
    ok.targets.find((x) => x.app === "api").calls.join() === "front",
  );
  t.expect(
    "D1 迁移目录进 extras",
    ok.targets.find((x) => x.app === "api").extras.includes("migrations"),
  );
  t.expect(
    "静态资源目录进 extras 且归一化",
    ok.targets.find((x) => x.app === "front").extras.join() === "dist/client",
  );
  t.expect("带 assets 的是前端", ok.targets.find((x) => x.app === "front").frontend);

  const noReason = resolveTargets({
    configs,
    spec: spec({ skip: [{ app: "front", network: "testnet", reason: " " }] }),
    network: "testnet",
  });
  t.expect(
    "skip 无理由红",
    noReason.errors.some((e) => e.includes("没写理由")),
  );
  const skipped = resolveTargets({
    configs,
    spec: spec({ skip: [{ app: "front", network: "testnet", reason: "未就绪" }] }),
    network: "testnet",
  });
  t.expect(
    "skip 有理由：不进目标、进 skipped",
    skipped.errors.length === 0 &&
      skipped.targets.length === 1 &&
      skipped.skipped[0].app === "front",
  );
  t.expect("指向被 skip 的 Worker 的边不算", skipped.targets[0].calls.length === 0);
  const ghost = resolveTargets({
    configs,
    spec: spec({ skip: [{ app: "gone", network: "testnet", reason: "x" }] }),
    network: "testnet",
  });
  t.expect(
    "skip 不存在的 app 红",
    ghost.errors.some((e) => e.includes("不存在的 app")),
  );
  const noProbe = resolveTargets({
    configs,
    spec: spec({ probes: { api: { testnet: "https://a/version" } } }),
    network: "testnet",
  });
  t.expect(
    "上线目标缺探针红",
    noProbe.errors.some((e) => e.includes("front") && e.includes("缺确认探针")),
  );
  const noMainnet = resolveTargets({ configs, spec: spec(), network: "mainnet" });
  t.expect(
    "没有 env.mainnet 又没 skip 红",
    noMainnet.errors.filter((e) => e.includes("env.mainnet")).length === 2,
  );
  t.expect(
    "mainnet 取 env.mainnet 段（name 继承顶层）",
    sectionOf({ name: "a", env: { mainnet: { services: [] } } }, "mainnet").name === "a",
  );
  t.expect(
    "容器 Dockerfile 目录进 extras",
    extrasOf({
      containers: [{ images: { base: { dockerfile: "./computer/Dockerfile" } } }],
    }).join() === "computer",
  );

  // 发现：假 apps/x/wrangler.jsonc 被扫到，wrangler.local.jsonc 与没有配置的目录不算。
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "release-targets-"));
  try {
    fs.mkdirSync(path.join(tmp, "apps/x"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "apps/x/wrangler.jsonc"),
      '{\n  // 注释\n  "name": "x-testnet",\n}\n',
    );
    fs.mkdirSync(path.join(tmp, "apps/local-only"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "apps/local-only/wrangler.local.jsonc"), "{}");
    fs.mkdirSync(path.join(tmp, "apps/plain"), { recursive: true });
    t.expect(
      "假 apps/x/wrangler.jsonc 被发现，local / 无配置的不算",
      discoverApps(tmp).join() === "x",
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // 真仓库：发现集 = 实际 wrangler 文件集，两网都无错（新 Worker 没探针 / 没 skip 即在此红）。
  const real = discoverApps(ROOT);
  const onDisk = fs
    .readdirSync(path.join(ROOT, "apps"))
    .filter((app) => fs.existsSync(path.join(ROOT, "apps", app, "wrangler.jsonc")))
    .sort();
  t.expect("真仓库发现集 = apps/*/wrangler.jsonc", real.join() === onDisk.join());
  const realTestnet = loadTargets("testnet");
  t.expect(
    `真仓库 testnet 无错：${realTestnet.errors.join("；")}`,
    realTestnet.errors.length === 0,
  );
  t.expect(
    "真仓库 testnet 含 strategy",
    realTestnet.targets.some((x) => x.app === "strategy"),
  );
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(cli);
