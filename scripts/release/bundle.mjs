#!/usr/bin/env node
// bundle.mjs — 发布产物打包（ADR-0334 §2 bundle job：自建 runner，无任何部署 secret）。
//
//   node scripts/release/bundle.mjs --network <testnet|mainnet> --sha <sha> --release <id> --out <dir>
//   node scripts/release/bundle.mjs --self-test
//
// 对 targets.mjs 发现集里该网的每个上线目标：
//   1. app 的 package.json 有 `release:prebuild` 就先跑它（环境带 SIGLA_RELEASE_NETWORK / SIGLA_RELEASE）：
//      web = vite 构建 + cf:postbuild（变量来自 apps/web/release-env/<network>.json），strategy = 沙箱 bundle；
//   2. `wrangler deploy --dry-run --outdir <out>/<app>/bundle --containers-rollout=none`：单文件 bundle，打包期不需要 docker
//     （自建 runner 不挂 docker.sock；bot 的容器镜像在托管 runner 上传时由 wrangler 构建）；删 .map（各 Worker 不上传 source map）；
//   3. 拷 wrangler.jsonc 与它引用的相对路径（静态资源、Dockerfile 目录、D1 迁移目录，targets.mjs extrasOf）。
// 最后写 manifest.json：{ network, sha, release, apps: { <app>: { wrangler, entry } } }。
// 托管 runner 的 deploy.mjs 用受信分支的脚本重新解析目标与顺序，manifest 只当数据（版本号校验 semver、入口校验路径）。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { lockedWranglerVersion } from "../deploy-advance.mjs";
import { argOf, envArgs, main, requireNetwork, ROOT, selfTester, UsageError } from "./lib.mjs";
import { releaseOrder } from "./order.mjs";
import { loadTargets } from "./targets.mjs";

/** dry-run 产物目录里的入口：唯一的 .js（文件名随 main 而变：web 是 worker.js，其余 index.js）。 */
export function entryOf(files) {
  const scripts = files.filter((f) => f.endsWith(".js"));
  if (scripts.length !== 1)
    throw new Error(`bundle 目录应恰有一个 .js 入口，实际：${scripts.join(", ") || "无"}`);
  return `bundle/${scripts[0]}`;
}

/** 发布序号：GitHub run id（两条入口 workflow_call / workflow_dispatch 共用一个全局单调序列）。 */
export function assertRelease(value) {
  if (!/^\d+$/.test(String(value ?? "")))
    throw new UsageError(`--release 须为数字（GitHub run id），实际：${value}`);
  return String(value);
}

function bundleOne(target, { network, release, sha, outDir, lock }) {
  const appDir = path.join(ROOT, "apps", target.app);
  const dest = path.join(outDir, target.app);
  const pkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"));
  console.log(`::group::bundle ${target.app}（${target.worker}）`);
  const env = {
    ...process.env,
    SIGLA_RELEASE_NETWORK: network,
    SIGLA_RELEASE: release,
    SIGLA_RELEASE_SHA: sha,
  };
  if (pkg.scripts?.["release:prebuild"]) {
    execFileSync("pnpm", ["run", "release:prebuild"], { cwd: appDir, stdio: "inherit", env });
  }
  execFileSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "deploy",
      "--dry-run",
      "--outdir",
      path.join(dest, "bundle"),
      "--containers-rollout=none",
      ...envArgs(network),
    ],
    { cwd: appDir, stdio: "inherit", env },
  );
  for (const file of fs.readdirSync(path.join(dest, "bundle"))) {
    if (file.endsWith(".map")) fs.rmSync(path.join(dest, "bundle", file));
  }
  fs.copyFileSync(path.join(appDir, "wrangler.jsonc"), path.join(dest, "wrangler.jsonc"));
  for (const rel of target.extras) {
    const from = path.join(appDir, rel);
    if (!from.startsWith(appDir + path.sep))
      throw new Error(`${target.app}：配置引用了 app 目录外的路径 ${rel}`);
    if (!fs.existsSync(from))
      throw new Error(`${target.app}：配置引用的 ${rel} 不存在（release:prebuild 没产出？）`);
    fs.cpSync(from, path.join(dest, rel), { recursive: true });
  }
  console.log("::endgroup::");
  return {
    wrangler: lockedWranglerVersion(lock, `apps/${target.app}`),
    entry: entryOf(fs.readdirSync(path.join(dest, "bundle"))),
  };
}

function cli(argv) {
  if (argv[0] === "--self-test") return selfTest();
  const network = requireNetwork(argOf(argv, "--network"));
  const sha = argOf(argv, "--sha");
  const out = argOf(argv, "--out");
  const release = assertRelease(argOf(argv, "--release"));
  if (!/^[0-9a-f]{40}$/.test(sha ?? "") || !out) {
    throw new UsageError(
      "用法：bundle --network <testnet|mainnet> --sha <40 位> --release <run id> --out <dir>",
    );
  }
  const { targets, errors, spec } = loadTargets(network);
  const ordered = releaseOrder(targets, spec.cycleAllowlist);
  if (errors.length + ordered.errors.length > 0) {
    throw new Error(`目标 / 顺序闸红：\n  - ${[...errors, ...ordered.errors].join("\n  - ")}`);
  }
  const outDir = path.resolve(out);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const lock = fs.readFileSync(path.join(ROOT, "pnpm-lock.yaml"), "utf8");
  const manifest = { network, sha, release, order: ordered.order, apps: {} };
  for (const app of ordered.order) {
    const target = targets.find((t) => t.app === app);
    manifest.apps[app] = bundleOne(target, { network, release, sha, outDir, lock });
  }
  fs.writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `✓ bundle ${network} release ${release} @ ${sha.slice(0, 9)}：${ordered.order.join(" → ")}`,
  );
}

function selfTest() {
  const t = selfTester("release/bundle");
  t.expect(
    "入口取唯一 .js",
    entryOf(["README.md", "worker.js", "worker.js.map"]) === "bundle/worker.js",
  );
  t.throws("多个 .js 入口报错", () => entryOf(["a.js", "b.js"]));
  t.throws("没有 .js 入口报错", () => entryOf(["a.wasm"]));
  t.expect("release 接受 run id", assertRelease(19473829101) === "19473829101");
  t.throws("release 拒非数字", () => assertRelease("1; rm -rf /"));
  t.throws("release 缺失报错", () => assertRelease(undefined));
  const web = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/package.json"), "utf8"));
  t.expect(
    "web 有 release:prebuild（构建 + postbuild）",
    /build-web-ci\.mjs.*--postbuild/.test(web.scripts["release:prebuild"] ?? ""),
  );
  const strategy = JSON.parse(
    fs.readFileSync(path.join(ROOT, "apps/strategy/package.json"), "utf8"),
  );
  t.expect(
    "strategy 有 release:prebuild（沙箱 bundle）",
    Boolean(strategy.scripts["release:prebuild"]),
  );
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(cli);
