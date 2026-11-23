#!/usr/bin/env node
// Sigla 改名的 Cloudflare 新旧资源对照（ADR-0304；testnet 与 mainnet 预置票共用）。
//
//   node scripts/sigla-cf-parity.mjs --network testnet --from <旧前缀> [--map 旧名=新名 ...] [--ignore 旧名,...]
//   node scripts/sigla-cf-parity.mjs --shared --from <旧前缀> [...]      不分网络的共享资源（pages / 行情图标 / 市场归档）
//
// 旧前缀经参数传入，不写进仓库（残留探针只认 ADR 白名单一句）。名字映射：小写前缀 → sigla、大写前缀 → SIGLA；
// 不规则的映射（如 pages 子域）用 --map 补。逐类比对，任一项缺失 / 不一致 exit 1：
//   Worker · 自定义域名 · Worker secret 名集合（只比名字）· workers.dev 开关 · Builds 触发分支
//   D1（d1_migrations 逐条一致）· R2 · KV · Queue
// --ignore 跳过已退役、确认不建对应物的旧资源（结尾单列）。
//
// 鉴权：cf CLI 的 default profile（与 scripts/cf-builds.mjs 同一条路），zshrc 的 CLOUDFLARE_API_TOKEN 剥掉。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const ACCOUNT_ID = "3dfd0b17e39266ada9e7817c05d83a55";
const NEW = "sigla";

const { values: args } = parseArgs({
  options: {
    network: { type: "string" },
    shared: { type: "boolean", default: false },
    from: { type: "string" },
    map: { type: "string", multiple: true, default: [] },
    ignore: { type: "string", default: "" },
  },
});
if (!args.from || (!args.shared && !["testnet", "mainnet"].includes(args.network ?? ""))) {
  console.error("用法: --network testnet|mainnet --from <旧前缀>  或  --shared --from <旧前缀>");
  process.exit(2);
}
const FROM = args.from.toLowerCase();
const explicit = new Map(args.map.map((pair) => pair.split("=")));
const ignored = new Set(args.ignore.split(",").filter(Boolean));

function token() {
  const env = { ...process.env };
  delete env.CLOUDFLARE_API_TOKEN;
  execFileSync("cf", ["--profile", "default", "auth", "whoami"], { env, stdio: "ignore" });
  const file = join(homedir(), "Library/Preferences/cloudflare/config/default.json");
  return JSON.parse(readFileSync(file, "utf8")).oauth_token;
}
const TOKEN = token();

async function api(path, init = {}) {
  const base = path.startsWith("/zones") ? "" : `/accounts/${ACCOUNT_ID}`;
  const response = await fetch(`https://api.cloudflare.com/client/v4${base}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
  });
  const body = await response.json();
  if (!body.success) throw new Error(`${path}: ${JSON.stringify(body.errors)}`);
  return body;
}

const mapName = (name) =>
  explicit.get(name) ??
  name.replaceAll(FROM, NEW).replaceAll(FROM.toUpperCase(), NEW.toUpperCase());

// 本次比对的旧资源：带旧前缀、且属于该网络（--shared = 名字里不带任何网络后缀）
const inScope = (name) => {
  if (!name.toLowerCase().includes(FROM) || ignored.has(name)) return false;
  const hasNetwork = /(test|main)net/.test(name);
  return args.shared ? !hasNetwork : name.includes(args.network);
};

const failures = [];
const rows = [];
const check = (kind, oldName, newName, ok, detail = "") => {
  rows.push(
    `${ok ? "✓" : "✗"} ${kind.padEnd(8)} ${oldName} → ${newName}${detail ? `  ${detail}` : ""}`,
  );
  if (!ok) failures.push(`${kind} ${oldName}`);
};

const workers = (await api("/workers/scripts")).result.map((script) => script.id);
const domains = (await api("/workers/domains")).result;
for (const oldWorker of workers.filter(inScope)) {
  const newWorker = mapName(oldWorker);
  if (!workers.includes(newWorker)) {
    check("worker", oldWorker, newWorker, false, "缺失");
    continue;
  }
  check("worker", oldWorker, newWorker, true);

  const secretNames = async (name) =>
    (await api(`/workers/scripts/${name}/secrets`)).result.map((secret) => secret.name).sort();
  const expected = (await secretNames(oldWorker)).map(mapName).sort();
  const actual = await secretNames(newWorker);
  const missing = expected.filter((name) => !actual.includes(name));
  const extra = actual.filter((name) => !expected.includes(name));
  check(
    "secrets",
    oldWorker,
    newWorker,
    missing.length === 0 && extra.length === 0,
    `${actual.length}/${expected.length}${missing.length ? ` 缺 ${missing.join(",")}` : ""}${extra.length ? ` 多 ${extra.join(",")}` : ""}`,
  );

  const subdomain = async (name) =>
    (await api(`/workers/scripts/${name}/subdomain`)).result.enabled;
  const [oldDev, newDev] = [await subdomain(oldWorker), await subdomain(newWorker)];
  check("workers.dev", oldWorker, newWorker, oldDev === newDev, `${oldDev} / ${newDev}`);

  for (const domain of domains.filter((entry) => entry.service === oldWorker)) {
    const hostname = mapName(domain.hostname);
    const bound = domains.some(
      (entry) => entry.hostname === hostname && entry.service === newWorker,
    );
    check("domain", domain.hostname, hostname, bound);
  }

  const tag = async (name) => (await api(`/workers/scripts/${name}/settings`)).result.tag ?? null;
  const branches = async (name) => {
    const id =
      (await api(`/workers/services/${name}`)).result.default_environment.script_tag ??
      (await tag(name));
    const triggers = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/builds/workers/${id}/triggers`,
      {
        headers: { authorization: `Bearer ${TOKEN}` },
      },
    ).then((response) => response.json());
    return (triggers.result ?? [])
      .flatMap((trigger) => trigger.branch_includes)
      .sort()
      .join(",");
  };
  const [oldBranches, newBranches] = [await branches(oldWorker), await branches(newWorker)];
  check(
    "builds",
    oldWorker,
    newWorker,
    oldBranches === "" || oldBranches === newBranches,
    `${oldBranches || "无"} / ${newBranches || "无"}`,
  );
}

const databases = (await api("/d1/database?per_page=100")).result;
const migrations = async (uuid) =>
  (
    await api(`/d1/database/${uuid}/query`, {
      method: "POST",
      body: JSON.stringify({ sql: "SELECT name FROM d1_migrations ORDER BY id" }),
    })
  ).result[0].results.map((row) => row.name);
for (const oldDb of databases.filter((db) => inScope(db.name))) {
  const newDb = databases.find((db) => db.name === mapName(oldDb.name));
  if (newDb === undefined) {
    check("d1", oldDb.name, mapName(oldDb.name), false, "缺失");
    continue;
  }
  const [oldList, newList] = [await migrations(oldDb.uuid), await migrations(newDb.uuid)];
  check(
    "d1",
    oldDb.name,
    newDb.name,
    oldList.join() === newList.join(),
    `迁移 ${newList.length}/${oldList.length}，末条 ${newList.at(-1) ?? "无"}`,
  );
}

const buckets = (await api("/r2/buckets?per_page=1000")).result.buckets.map(
  (bucket) => bucket.name,
);
const bucketDomains = async (name) =>
  (await api(`/r2/buckets/${name}/domains/custom`)).result.domains.map((entry) => entry.domain);
for (const bucket of buckets.filter(inScope)) {
  const target = mapName(bucket);
  const exists = buckets.includes(target);
  check("r2", bucket, target, exists);
  if (!exists) continue;
  const bound = await bucketDomains(target);
  for (const domain of await bucketDomains(bucket)) {
    check("r2 domain", domain, mapName(domain), bound.includes(mapName(domain)));
  }
}

const namespaces = (await api("/storage/kv/namespaces?per_page=100")).result.map((ns) => ns.title);
for (const ns of namespaces.filter(inScope))
  check("kv", ns, mapName(ns), namespaces.includes(mapName(ns)));

const queues = (await api("/queues")).result.map((queue) => queue.queue_name);
for (const queue of queues.filter(inScope))
  check("queue", queue, mapName(queue), queues.includes(mapName(queue)));

console.log(rows.join("\n"));
if (ignored.size > 0) console.log(`\n跳过（已退役、不建对应物）：${[...ignored].join(", ")}`);
if (failures.length > 0) {
  console.error(`\n${failures.length} 项不一致：${failures.join("; ")}`);
  process.exit(1);
}
console.log(`\n全部 ${rows.length} 项对齐。`);
