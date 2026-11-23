#!/usr/bin/env node
// build-ci.mjs — CI / 发布 bundle / 手动部署共用的运营台构建入口（ADR-0318 §4.2 / ADR-0334 §2，SIG-263）。
//
//   SIGLA_RELEASE_NETWORK=testnet|mainnet SIGLA_RELEASE=<run id> node scripts/build-ci.mjs
//
// 1. 从 apps/ops/release-env/<network>.json 取公开构建变量（Turnstile site key）注入 vite；
//    site key 缺失 = 直接抛（fail closed：线上缺 key 时登录页本来就不许提交，别让构建静默产出坏产物）。
// 2. `vite build` 产出 dist/（含 public/_headers）。
// 3. 写 dist/version.json `{ ok: true, release }`：发布管线确认探针（ADR-0318 §4.2 / §4.4）轮询它；
//    本地 / 手动构建没有 SIGLA_RELEASE → null，与 apps/web 同形。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const APP = path.resolve(import.meta.dirname, "..");
const NETWORKS = ["testnet", "mainnet"];
const network = process.env["SIGLA_RELEASE_NETWORK"] ?? "testnet";
if (!NETWORKS.includes(network))
  throw new Error(`SIGLA_RELEASE_NETWORK 须为 ${NETWORKS.join(" | ")}，实际：${network}`);

const envFile = path.join(APP, "release-env", `${network}.json`);
if (!fs.existsSync(envFile))
  throw new Error(`没有 ${path.relative(APP, envFile)}：该网的运营台构建变量未进仓库`);
const json = JSON.parse(fs.readFileSync(envFile, "utf8"));
const buildEnv = Object.fromEntries(Object.entries(json).filter(([key]) => !key.startsWith("$")));
if (
  typeof buildEnv["VITE_TURNSTILE_SITE_KEY"] !== "string" ||
  buildEnv["VITE_TURNSTILE_SITE_KEY"] === ""
)
  throw new Error(
    `${path.relative(APP, envFile)} 缺 VITE_TURNSTILE_SITE_KEY：线上登录页会 fail closed`,
  );

execFileSync("pnpm", ["exec", "vite", "build"], {
  cwd: APP,
  stdio: "inherit",
  env: { ...process.env, ...buildEnv },
});

const release = process.env["SIGLA_RELEASE"] ?? null;
fs.writeFileSync(
  path.join(APP, "dist", "version.json"),
  `${JSON.stringify({ ok: true, release })}\n`,
);
console.log(`[ops-build] ${network} 构建完成（release=${release ?? "null"}）`);
