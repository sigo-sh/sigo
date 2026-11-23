#!/usr/bin/env node
// build-web-ci.mjs — CI、`pnpm check` 与发布 bundle 共用的 web 生产构建入口（ADR-0308 §4，SIGLA-2499；ADR-0334 §2）。
//
//   node scripts/build-web-ci.mjs [--network testnet|mainnet] [--postbuild]
//       以 apps/web/release-env/<network>.json 的构建变量跑 `pnpm build:web`（默认 testnet）；
//       --postbuild 再以同一份变量跑 `pnpm -F web cf:postbuild`（发布 bundle 用，SIGLA_RELEASE 从调用方环境透传）。
//
// 构建变量只在 release-env 文件里写一份：ci.yml 的 build job、scripts/check.mjs、scripts/release/bundle.mjs 都调这条命令。
// 全是公开值，不含任何 secret（ADR-0308 §7）。SIGLA_PUBLIC_API_BASE_URL 缺失时生产构建直接抛（vite.config.mts），
// cf:postbuild 同样硬失败（ADR-0334 Consequences）。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");

/** 某网的公开构建变量（apps/web/release-env/<network>.json，`$` 开头的键是注释）。 */
export function releaseEnvOf(network, root = ROOT) {
  const file = path.join(root, "apps/web/release-env", `${network}.json`);
  if (!fs.existsSync(file))
    throw new Error(`没有 ${path.relative(root, file)}：该网的 web 构建变量未进仓库`);
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  return Object.freeze(
    Object.fromEntries(Object.entries(json).filter(([key]) => !key.startsWith("$"))),
  );
}

/** 固定的公开构建变量（CI 构建与 testnet 部署同形）。 */
export const BUILD_WEB_ENV = releaseEnvOf("testnet");

// runner 容器里 localhost 同时映射 ::1 与 127.0.0.1：TanStack Start 预渲染起的 vite preview 只监听到 ::1，
// 自取 `http://localhost:<port>` 却连 127.0.0.1，全部失败且错误被吞（failOnError:false）→ 0 页、缺 _shell.html，
// postbuild 红。IPv4 优先让两侧落到同一地址（NODE_OPTIONS 在 turbo 默认透传名单内）。本机同样适用，无副作用。
const IPV4_FIRST = "--dns-result-order=ipv4first";

/**
 * 子进程环境：继承调用方环境 + 该网构建变量；NODE_OPTIONS 追加 IPv4 优先，不覆盖已有值。
 * @param {Record<string, string | undefined>} env
 * @param {Readonly<Record<string, string>>} [buildEnv]
 */
export function buildWebEnv(env, buildEnv = BUILD_WEB_ENV) {
  const nodeOptions = [env.NODE_OPTIONS, IPV4_FIRST].filter(Boolean).join(" ");
  // SIGLA_BUNDLE_STATS：包体预算闸（arch-bundle-budget）要的 chunk→模块清单，写到 apps/web/.bundle-stats/（dist/ 之外，不发布）。
  return { ...env, ...buildEnv, SIGLA_BUNDLE_STATS: "1", NODE_OPTIONS: nodeOptions };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const networkIndex = argv.indexOf("--network");
  const network = networkIndex >= 0 ? argv[networkIndex + 1] : "testnet";
  const env = buildWebEnv(process.env, releaseEnvOf(network));
  const build = spawnSync("pnpm", ["build:web"], { cwd: ROOT, stdio: "inherit", env });
  if (build.status !== 0 || !argv.includes("--postbuild")) process.exit(build.status ?? 1);
  const post = spawnSync("pnpm", ["-F", "web", "cf:postbuild"], {
    cwd: ROOT,
    stdio: "inherit",
    env,
  });
  process.exit(post.status ?? 1);
}
