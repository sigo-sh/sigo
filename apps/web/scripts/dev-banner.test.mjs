import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  checkLocalWorkers,
  devBannerLines,
  gitIn,
  localChangeStatus,
  remoteDriftLines,
  workspaceDependencyClosure,
} from "./dev-banner.mjs";

// eslint-disable-next-line no-control-regex -- 去掉 ANSI 颜色再断言文本
const plain = (lines) => lines.map((line) => line.replace(/\u001b\[\d+m/g, ""));

describe("devBannerLines", () => {
  it("打印 network / backend / api / bot origin / auth 模式", () => {
    expect(
      plain(
        devBannerLines({
          network: "testnet",
          backend: "remote",
          apiOrigin: "https://api.testnet.sigla.pro",
          botOrigin: "https://bot.testnet.sigla.pro",
          autoAuth: false,
        }),
      ),
    ).toEqual([
      "  Sigla dev",
      "  network   testnet",
      "  backend   remote（SIGLA_DEV_BACKEND）",
      "  api       https://api.testnet.sigla.pro",
      "  bot       https://bot.testnet.sigla.pro",
      "  auth      扫码配对",
    ]);
  });

  it("DEV_AUTO_AUTH=1 标成自动登录", () => {
    const lines = plain(
      devBannerLines({
        network: "testnet",
        backend: "local",
        apiOrigin: "http://localhost:8787",
        botOrigin: "http://localhost:8788",
        autoAuth: true,
      }),
    );
    expect(lines).toContain("  auth      DEV_AUTO_AUTH（本地私钥自动登录）");
    expect(lines).toContain("  backend   local（SIGLA_DEV_BACKEND）");
  });
});

describe("workspaceDependencyClosure", () => {
  const packages = [
    { dir: "apps/server", name: "server", dependencies: ["@sigla/users", "hono"] },
    { dir: "contexts/users", name: "@sigla/users", dependencies: ["@sigla/shared-kernel"] },
    { dir: "packages/shared-kernel", name: "@sigla/shared-kernel", dependencies: ["@sigla/users"] },
    { dir: "contexts/perps", name: "@sigla/perps", dependencies: [] },
  ];

  it("Worker 自身 + 传递依赖的 workspace 包（含环），不含无关包与外部依赖", () => {
    expect(workspaceDependencyClosure(packages, "apps/server")).toEqual([
      "apps/server",
      "contexts/users",
      "packages/shared-kernel",
    ]);
  });
});

describe("localChangeStatus", () => {
  let repo;
  const sh = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  };
  const commit = (message) => {
    sh("add", "-A");
    sh("commit", "-qm", message);
    return sh("rev-parse", "HEAD");
  };
  const status = (sha) =>
    localChangeStatus({ git: gitIn(repo), sha, paths: ["apps/server", "contexts/users"] });

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "dev-banner-"));
    sh("init", "-q");
    sh("config", "user.email", "t@example.com");
    sh("config", "user.name", "t");
    write("apps/server/a.ts", "1");
    write("contexts/users/b.ts", "1");
    write("apps/web/c.ts", "1");
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("工作区与部署 SHA 一致 = clean", () => {
    expect(status(commit("deployed"))).toBe("clean");
  });

  it("后端目录有未提交改动 / 新文件 / 本地新提交 = changed", () => {
    const deployed = commit("deployed");
    write("contexts/users/b.ts", "2");
    expect(status(deployed)).toBe("changed");
    sh("checkout", "-q", "--", ".");
    write("apps/server/new.ts", "1");
    expect(status(deployed)).toBe("changed");
    commit("local work");
    expect(status(deployed)).toBe("changed");
  });

  it("只改了后端以外的目录 = clean", () => {
    const deployed = commit("deployed");
    write("apps/web/c.ts", "2");
    expect(status(deployed)).toBe("clean");
  });

  it("本地落后于 staging（staging 有本地没有的后端提交）不算本地改动", () => {
    const base = commit("base");
    write("apps/server/a.ts", "2");
    const deployed = commit("deployed newer");
    sh("checkout", "-q", base);
    expect(status(deployed)).toBe("clean");
  });

  it("部署 SHA 本地不存在（没 fetch）= unknown-sha", () => {
    commit("base");
    expect(status("0123456789abcdef0123456789abcdef01234567")).toBe("unknown-sha");
  });
});

const json = (body) => new Response(JSON.stringify(body), { status: 200 });
const refused = () => Promise.reject(new TypeError("fetch failed"));

describe("checkLocalWorkers", () => {
  const workers = [
    { name: "server", origin: "http://localhost:8787", startCommand: "pnpm -F server dev" },
    { name: "bot", origin: "http://localhost:8788", startCommand: "pnpm -F bot dev" },
  ];
  const noWait = { sleep: () => Promise.resolve(), onWaiting: () => undefined };

  it("两个 Worker 都起了：ok，各报一行", async () => {
    const result = await checkLocalWorkers({
      fetch: () => Promise.resolve(json({ ok: true })),
      workers,
      ...noWait,
    });
    expect(result.ok).toBe(true);
    expect(plain(result.lines)).toEqual([
      "  ✓ server  http://localhost:8787",
      "  ✓ bot     http://localhost:8788",
    ]);
  });

  it("首探没应答立即提示启动命令；等不到报错，晚起的 Worker 重试后算 ok", async () => {
    let botCalls = 0;
    const fetch = (url) => {
      if (url.startsWith("http://localhost:8787")) return refused();
      botCalls += 1;
      return botCalls < 3 ? refused() : Promise.resolve(json({ ok: true }));
    };
    const waiting = [];
    const result = await checkLocalWorkers({
      fetch,
      workers,
      attempts: 5,
      sleep: () => Promise.resolve(),
      onWaiting: (line) => waiting.push(line),
    });
    expect(plain(waiting)).toEqual([
      "  … server  http://localhost:8787 还没应答，等它起；没起就另开终端跑：pnpm -F server dev",
      "  … bot     http://localhost:8788 还没应答，等它起；没起就另开终端跑：pnpm -F bot dev",
    ]);
    expect(result.ok).toBe(false);
    expect(plain(result.lines)).toEqual([
      "  ✗ server  http://localhost:8787 没响应——本地 Worker 没起？另开终端跑：pnpm -F server dev",
      "  ✓ bot     http://localhost:8788",
    ]);
  });

  it("探的是 /version", async () => {
    const urls = [];
    await checkLocalWorkers({
      fetch: (url) => (urls.push(url), Promise.resolve(json({ ok: true }))),
      workers,
      ...noWait,
    });
    expect(urls).toEqual(["http://localhost:8787/version", "http://localhost:8788/version"]);
  });
});

describe("remoteDriftLines", () => {
  const workers = [
    {
      name: "server",
      origin: "https://api.testnet.sigla.pro",
      paths: ["apps/server", "contexts/users"],
    },
    { name: "bot", origin: "https://bot.testnet.sigla.pro", paths: ["apps/bot"] },
  ];
  const fetch = (url) =>
    Promise.resolve(
      json({ ok: true, sha: url.includes("api.") ? "a".repeat(40) : "b".repeat(40) }),
    );

  it("本地有后端改动：黄字提示改用 SIGLA_DEV_BACKEND=local", async () => {
    const lines = plain(
      await remoteDriftLines({
        fetch,
        workers,
        changeStatus: ({ paths }) => (paths[0] === "apps/bot" ? "changed" : "clean"),
      }),
    );
    expect(lines).toEqual([
      "  ⚠ 后端改动未生效：本地 apps/bot（含依赖的 workspace 包）相对 staging bot（bbbbbbb）有改动，页面打的是线上旧版——要验本地后端改用 SIGLA_DEV_BACKEND=local",
    ]);
  });

  it("本地无后端改动：不出提示", async () => {
    expect(await remoteDriftLines({ fetch, workers, changeStatus: () => "clean" })).toEqual([]);
  });

  it("staging SHA 本地没有 / 取不到 SHA：说明判不了，不冒充无改动", async () => {
    const lines = plain(
      await remoteDriftLines({
        fetch: (url) => (url.includes("api.") ? fetch(url) : refused()),
        workers,
        changeStatus: () => "unknown-sha",
      }),
    );
    expect(lines).toEqual([
      "  · staging server 部署于 aaaaaaa，本地没有这个提交（git fetch 后重启 dev 再判）",
      "  · staging bot 版本取不到（https://bot.testnet.sigla.pro/version），无法判断本地后端改动是否已部署",
    ]);
  });
});
