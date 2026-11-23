// dev 启动横幅（SIGLA-1844）：vite dev server 起来后打印本次连的是哪套后端，并对两种认知陷阱主动报警——
//   local  → 本地 server / bot Worker 没起（页面只会显示「Couldn't reach Bot」）：探 `/version`，没起就报错 + 给启动命令
//   remote → 本地改了 apps/server / apps/bot（含其依赖的 workspace 包）但页面打的是 staging 旧版：
//            取 staging `/version` 的部署 SHA，本地相对它有改动就黄字提示切 local
// 只在 `vite serve` 装（apply: "serve"），生产构建不经过。纯 JS（.mjs）：vite.config.mts 由 node 直接执行。

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const color = (code) => (text) => `\u001b[${code}m${text}\u001b[39m`;
const red = color(31);
const green = color(32);
const yellow = color(33);
const cyan = color(36);

/**
 * @param {{ network: string, backend: "remote" | "local", apiOrigin: string, botOrigin: string, autoAuth: boolean }} input
 * @returns {string[]}
 */
export function devBannerLines({ network, backend, apiOrigin, botOrigin, autoAuth }) {
  return [
    `  ${cyan("Sigla dev")}`,
    `  network   ${network}`,
    `  backend   ${backend}（SIGLA_DEV_BACKEND）`,
    `  api       ${apiOrigin}`,
    `  bot       ${botOrigin}`,
    `  auth      ${autoAuth ? "DEV_AUTO_AUTH（本地私钥自动登录）" : "扫码配对"}`,
  ];
}

/**
 * 一个 Worker 部署产物取决于的源码目录：Worker 自身 + `dependencies` 里传递可达的 workspace 包。
 * devDependencies 不进部署产物，不算。
 * @param {{ dir: string, name: string, dependencies: string[] }[]} packages
 * @param {string} entryDir
 * @returns {string[]}
 */
export function workspaceDependencyClosure(packages, entryDir) {
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const entry = packages.find((pkg) => pkg.dir === entryDir);
  if (!entry) throw new Error(`workspace 里没有 ${entryDir}`);
  const seen = new Set([entry.dir]);
  const queue = [entry];
  while (queue.length > 0) {
    for (const dependency of queue.shift().dependencies) {
      const pkg = byName.get(dependency);
      if (pkg && !seen.has(pkg.dir)) {
        seen.add(pkg.dir);
        queue.push(pkg);
      }
    }
  }
  return [...seen];
}

/**
 * @typedef {(args: string[]) => { status: number | null, stdout: string }} Git
 * @param {string} cwd
 * @returns {Git}
 */
export function gitIn(cwd) {
  return (args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" });
    return { status: result.status, stdout: result.stdout ?? "" };
  };
}

/**
 * 本地（工作区，含未提交与未跟踪文件）在 `paths` 下有没有**部署 SHA 不含**的改动。
 * 以 merge-base 为基：本地只是落后于 staging 时不算——那不是「本地改动未生效」。
 * @param {{ git: Git, sha: string, paths: string[] }} input
 * @returns {"changed" | "clean" | "unknown-sha"}
 */
export function localChangeStatus({ git, sha, paths }) {
  if (git(["cat-file", "-e", `${sha}^{commit}`]).status !== 0) return "unknown-sha";
  const base = git(["merge-base", "HEAD", sha]);
  if (base.status !== 0) return "unknown-sha";
  const diff = git(["diff", "--quiet", base.stdout.trim(), "--", ...paths]);
  if (diff.status !== 0) return "changed";
  const untracked = git(["ls-files", "--others", "--exclude-standard", "--", ...paths]);
  return untracked.stdout.trim() === "" ? "clean" : "changed";
}

const PROBE_TIMEOUT_MS = 3_000;
const padName = (name) => name.padEnd(6);

/** `/version` 的 JSON；没响应 / 非 2xx / 坏 JSON = null。 */
async function readVersion(fetch, origin) {
  try {
    const res = await fetch(`${origin}/version`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/**
 * local 模式：逐个等本地 Worker 的 `/version` 应答。根 `pnpm dev` 下 Worker 与 vite 并发起（server 还要先跑 D1 迁移），
 * 故首探没应答先经 `onWaiting` 立即给出启动命令，再重试；整段等不到才算失败。
 * @param {{ fetch: typeof globalThis.fetch, workers: { name: string, origin: string, startCommand: string }[], onWaiting: (line: string) => void, attempts?: number, sleep?: (ms: number) => Promise<void> }} input
 * @returns {Promise<{ ok: boolean, lines: string[] }>}
 */
export async function checkLocalWorkers({
  fetch,
  workers,
  onWaiting,
  attempts = 30,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const results = await Promise.all(
    workers.map(async ({ name, origin, startCommand }) => {
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        if ((await readVersion(fetch, origin)) !== null) {
          return { ok: true, line: `  ${green("✓")} ${padName(name)}  ${origin}` };
        }
        if (attempt === 1) {
          onWaiting(
            yellow(
              `  … ${padName(name)}  ${origin} 还没应答，等它起；没起就另开终端跑：${startCommand}`,
            ),
          );
        }
        if (attempt < attempts) await sleep(2_000);
      }
      return {
        ok: false,
        line: red(
          `  ✗ ${padName(name)}  ${origin} 没响应——本地 Worker 没起？另开终端跑：${startCommand}`,
        ),
      };
    }),
  );
  return { ok: results.every((result) => result.ok), lines: results.map((result) => result.line) };
}

/**
 * remote 模式：staging 部署的 SHA（`/version`，SIGLA-1845）对本地工作区，本地有未部署的后端改动就提示切 local。
 * 无改动不出行。
 * @param {{ fetch: typeof globalThis.fetch, workers: { name: string, origin: string, paths: string[] }[], changeStatus: (input: { sha: string, paths: string[] }) => "changed" | "clean" | "unknown-sha" }} input
 * @returns {Promise<string[]>}
 */
export async function remoteDriftLines({ fetch, workers, changeStatus }) {
  const lines = await Promise.all(
    workers.map(async ({ name, origin, paths }) => {
      const version = await readVersion(fetch, origin);
      const sha = typeof version?.sha === "string" ? version.sha : null;
      if (sha === null) {
        return `  · staging ${name} 版本取不到（${origin}/version），无法判断本地后端改动是否已部署`;
      }
      const short = sha.slice(0, 7);
      switch (changeStatus({ sha, paths })) {
        case "changed":
          return yellow(
            `  ⚠ 后端改动未生效：本地 ${paths[0]}（含依赖的 workspace 包）相对 staging ${name}（${short}）有改动，` +
              "页面打的是线上旧版——要验本地后端改用 SIGLA_DEV_BACKEND=local",
          );
        case "unknown-sha":
          return `  · staging ${name} 部署于 ${short}，本地没有这个提交（git fetch 后重启 dev 再判）`;
        case "clean":
          return null;
      }
    }),
  );
  return lines.filter((line) => line !== null);
}

const WORKSPACE_GROUPS = ["apps", "contexts", "packages", "tooling"];

/** 读仓库里全部 workspace 包的 { dir, name, dependencies }（dir 相对仓库根）。 */
function readWorkspacePackages(repoRoot) {
  return WORKSPACE_GROUPS.flatMap((group) => {
    const groupDir = path.join(repoRoot, group);
    if (!existsSync(groupDir)) return [];
    return readdirSync(groupDir, { withFileTypes: true }).flatMap((entry) => {
      const manifest = path.join(groupDir, entry.name, "package.json");
      if (!entry.isDirectory() || !existsSync(manifest)) return [];
      const pkg = JSON.parse(readFileSync(manifest, "utf8"));
      return [
        {
          dir: `${group}/${entry.name}`,
          name: pkg.name,
          dependencies: Object.keys(pkg.dependencies ?? {}),
        },
      ];
    });
  });
}

/** `SIGLA_API_PORT=8790 pnpm -F server dev`：恒带端口，与本次 dev 的 origin 一一对上。 */
function startCommand(filter, portVar, origin) {
  return `${portVar}=${new URL(origin).port} pnpm -F ${filter} dev`;
}

/**
 * @param {{ repoRoot: string, network: string, backend: "remote" | "local", apiOrigin: string, botOrigin: string, autoAuth: boolean }} options
 * @returns {import("vite").Plugin}
 */
export function devBannerPlugin(options) {
  const { repoRoot, backend, apiOrigin, botOrigin } = options;
  /** @param {import("vite").Logger} logger */
  async function check(logger) {
    if (backend === "local") {
      const result = await checkLocalWorkers({
        fetch,
        onWaiting: (line) => logger.warn(line),
        workers: [
          {
            name: "server",
            origin: apiOrigin,
            startCommand: startCommand("server", "SIGLA_API_PORT", apiOrigin),
          },
          {
            name: "bot",
            origin: botOrigin,
            startCommand: startCommand("bot", "SIGLA_BOT_PORT", botOrigin),
          },
        ],
      });
      if (result.ok) logger.info(result.lines.join("\n"));
      else logger.error(result.lines.join("\n"));
      return;
    }
    const packages = readWorkspacePackages(repoRoot);
    const git = gitIn(repoRoot);
    const lines = await remoteDriftLines({
      fetch,
      workers: [
        {
          name: "server",
          origin: apiOrigin,
          paths: workspaceDependencyClosure(packages, "apps/server"),
        },
        { name: "bot", origin: botOrigin, paths: workspaceDependencyClosure(packages, "apps/bot") },
      ],
      changeStatus: ({ sha, paths }) => localChangeStatus({ git, sha, paths }),
    });
    if (lines.length > 0) logger.warn(lines.join("\n"));
  }
  return {
    name: "sigla-dev-banner",
    apply: "serve",
    configureServer(server) {
      server.httpServer?.once("listening", () => {
        const { logger } = server.config;
        logger.info(`\n${devBannerLines(options).join("\n")}\n`);
        check(logger).catch((error) => logger.warn(`  · dev 横幅后端检查失败：${String(error)}`));
      });
    },
  };
}
