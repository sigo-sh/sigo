#!/usr/bin/env node
/**
 * 本地验证槽位：多 worktree 并行验证时，独占 web dev server 端口 / iOS 模拟器。
 *
 * 为什么是脚本不是 skill 文字：拿锁 → 清端口 → 起服务 → 验归属 → 释放，让 agent 照文字
 * 各拼各的命令，跳一步就会验到别人的代码或把锁永远留在那（会话崩了没人释放）。
 *
 * 锁 = `<git-common-dir>/locks/<name>/` 目录（mkdir 原子），所有 worktree 共见；
 * `owner.json` 记录持有者。服务进程已死、或锁龄超过 --max-age，即视为残留，下一个人自动回收。
 *
 * 用法（在被验代码所在检出里跑，脚本按自身所在检出定位）：
 *   node scripts/dev-slot.mjs web start [--ticket SIGLA-1] [--wait <秒>] [--max-age <分>]
 *   node scripts/dev-slot.mjs web stop
 *   node scripts/dev-slot.mjs ios start [--udid <UDID> | --sim "iPhone 17"] [--build] [--clear] [--ticket ..] [--wait ..]
 *     （不给 --udid / --sim 时自动挑一台已 boot、无锁、无活 agent-device session 的 iPhone）
 *   node scripts/dev-slot.mjs ios stop
 *   node scripts/dev-slot.mjs status
 *   node scripts/dev-slot.mjs --self-test
 *
 * web 端口由当前检出的 DEV_AUTO_AUTH 决定：0/未设 → 只用 7001（复用 ego-browser 里的 MetaMask 登录态）；
 * 1 → 7001 起依次找空闲槽位（web 7001+i / API 8787+i / Bot 8887+i / strategy 8987+i / execution 9087+i）。
 * 起哪些进程由 SIGLA_DEV_BACKEND 决定（SIGLA-1843）：remote（默认）只起 web；local 再起本地 server + bot + strategy + execution 四个
 * Worker（execution = 交易执行环境，SIG-88）。
 * start 成功后 stdout 打一行 JSON。
 * 退出码：0 成功 · 1 出错 · 3 槽位被占（未给 --wait 或等超时）。
 */
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  parseEnv,
  readWebEnvFiles,
  resolveAutoAuth,
  resolveDevBackendMode,
} from "./web-dev-env.mjs";

// DEV_SLOT_FAKE_CHECKOUT 只给 self-test 的并发竞争用例模拟「不同检出」，日常不要设
const CHECKOUT =
  process.env.DEV_SLOT_FAKE_CHECKOUT ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB_PORT_BASE = 7001;
const API_PORT_BASE = 8787;
// 与 API 段错开：bot dev 默认 8788 正好落在 API 第 2 槽上
const BOT_PORT_BASE = 8887;
// strategy dev 默认 8789 正好落在 API 第 3 槽上：同样错开一段（SIGLA-1978）
const STRATEGY_PORT_BASE = 8987;
// 交易执行环境（SIG-88）：再错开一段
const EXECUTION_PORT_BASE = 9087;
const MAX_WEB_SLOTS = 6;
const DEFAULT_MAX_AGE_MIN = 90;
const READY_TIMEOUT_MS = 180_000;
const EXIT_BUSY = 3;

// ── 纯函数（self-test 覆盖）────────────────────────────────────────────────

/** 候选 web 槽位：自动签名可并行多槽，MetaMask 登录态只认 7001 这个 origin。 */
export function webSlots(autoAuth) {
  const count = autoAuth ? MAX_WEB_SLOTS : 1;
  return Array.from({ length: count }, (_, i) => ({
    webPort: WEB_PORT_BASE + i,
    apiPort: API_PORT_BASE + i,
    botPort: BOT_PORT_BASE + i,
    strategyPort: STRATEGY_PORT_BASE + i,
    executionPort: EXECUTION_PORT_BASE + i,
  }));
}

/** 本槽位真正要听的端口：remote 只有 web，local 再加四个本地 Worker。 */
export function slotPorts(slot, backend) {
  return backend === "local"
    ? [slot.webPort, slot.apiPort, slot.botPort, slot.strategyPort, slot.executionPort]
    : [slot.webPort];
}

/** 锁是否残留：服务进程已死，或锁龄超过上限（会话崩了服务还活着的情况）。 */
export function isStale(owner, { isAlive, now, maxAgeMs }) {
  if (owner === null) return true;
  if (now - owner.acquiredAt > maxAgeMs) return true;
  if (owner.servicePid === undefined) return false; // 刚拿锁、服务还没起
  return !isAlive(owner.servicePid);
}

export function isUnder(child, root) {
  return child === root || child.startsWith(root + path.sep);
}

// ── 进程 / 端口 ────────────────────────────────────────────────────────────

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  return result.status === 0 ? result.stdout.trim() : "";
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function listenerPids(port) {
  return run("lsof", ["-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"])
    .split("\n")
    .filter(Boolean)
    .map(Number);
}

function cwdOf(pid) {
  const line = run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"])
    .split("\n")
    .find((l) => l.startsWith("n"));
  return line ? line.slice(1) : "";
}

function killPids(pids, signal) {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // 已退出
    }
  }
}

async function freePorts(ports) {
  const deadline = Date.now() + 10_000;
  killPids(ports.flatMap(listenerPids), "SIGTERM");
  while (ports.some((p) => listenerPids(p).length > 0)) {
    if (Date.now() > deadline) {
      killPids(ports.flatMap(listenerPids), "SIGKILL");
      await sleep(500);
      break;
    }
    await sleep(300);
  }
  const still = ports.filter((p) => listenerPids(p).length > 0);
  if (still.length > 0) fail(`端口仍被占用：${still.join(", ")}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── 锁 ─────────────────────────────────────────────────────────────────────

function locksDir() {
  const common = run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: CHECKOUT,
  });
  if (common === "") fail("不在 git 仓库里");
  const dir = path.join(common, "locks");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function readOwner(lockDir) {
  try {
    return JSON.parse(readFileSync(path.join(lockDir, "owner.json"), "utf8"));
  } catch {
    return null;
  }
}

function writeOwner(lockDir, owner) {
  writeFileSync(path.join(lockDir, "owner.json"), JSON.stringify(owner, null, 2));
}

/**
 * 本检出的本地后端栈（`web start` 且 backend=local）的端口 → mobile 的 `EXPO_PUBLIC_SIGLA_*_BASE_URL`（只在 `__DEV__` 生效）。
 * 没有栈（或栈指向远端）返回 `{}`：mobile 照 `.env.local` / 按网络的线上 origin。模拟器经 localhost 直连本机端口。
 */
export function mobileStackEnv(owner) {
  if (!owner?.apiPort) return {};
  const origin = (port) => `http://127.0.0.1:${port}`;
  return {
    EXPO_PUBLIC_SIGLA_API_BASE_URL: origin(owner.apiPort),
    EXPO_PUBLIC_SIGLA_BOT_BASE_URL: origin(owner.botPort),
    EXPO_PUBLIC_SIGLA_STRATEGY_BASE_URL: origin(owner.strategyPort),
    EXPO_PUBLIC_SIGLA_EXECUTION_BASE_URL: origin(owner.executionPort),
  };
}

/** 本检出里活着的本地栈的 owner（没有则 null）。 */
function liveLocalStack() {
  const dir = locksDir();
  for (const name of readdirSync(dir).filter((n) => n.startsWith("web-"))) {
    const owner = readOwner(path.join(dir, name));
    if (owner?.checkout === CHECKOUT && owner.backend === "local" && isAlive(owner.servicePid)) {
      return owner;
    }
  }
  return null;
}

/**
 * 锁目录内的全局短互斥：读 owner → 判残留 → 删 → 建 必须一气呵成。只靠 mkdir 不够——
 * mkdir 与写 owner.json 之间有空窗，并发者会读到空 owner 当残留删掉，两边同时「拿到」锁。
 * 临界区只有几次文件操作；互斥超过 10s 未释放视为持有者崩了，强制回收。
 */
export function withMutex(dir, fn) {
  const mutex = path.join(dir, ".mutex");
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      mkdirSync(mutex);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(mutex).mtimeMs > 10_000)
          rmSync(mutex, { recursive: true, force: true });
      } catch {
        // 刚被释放
      }
      if (Date.now() > deadline) throw new Error("锁互斥 30s 拿不到");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(mutex, { recursive: true, force: true });
  }
}

/**
 * 尝试拿一把锁。成功返回 { lockDir, reclaimed }；本检出已持有返回 { mine: true }；
 * 被活着的持有者占着返回 { busy: owner }。残留锁先回收（调用方负责清掉它留下的服务）。
 */
export function tryAcquire(dir, name, { ticket, maxAgeMs, isAliveFn = isAlive, now = Date.now() }) {
  const lockDir = path.join(dir, name);
  return withMutex(dir, () => {
    let reclaimed = null;
    if (existsSync(lockDir)) {
      const owner = readOwner(lockDir);
      if (owner?.checkout === CHECKOUT) return { lockDir, reclaimed: owner, mine: true };
      if (!isStale(owner, { isAlive: isAliveFn, now, maxAgeMs })) return { busy: owner };
      reclaimed = owner;
      rmSync(lockDir, { recursive: true, force: true });
    }
    mkdirSync(lockDir);
    writeOwner(lockDir, { checkout: CHECKOUT, ticket, acquiredAt: now });
    return { lockDir, reclaimed };
  });
}

/** 只释放本检出持有的锁：失败清理时绝不能删到别人的。 */
export function releaseLock(lockDir) {
  withMutex(path.dirname(lockDir), () => {
    if (readOwner(lockDir)?.checkout === CHECKOUT)
      rmSync(lockDir, { recursive: true, force: true });
  });
}

async function acquireAny(names, opts, waitSec) {
  const dir = locksDir();
  const deadline = Date.now() + waitSec * 1000;
  let lastBusy = null;
  for (;;) {
    for (const name of names) {
      const result = tryAcquire(dir, name, { ...opts, now: Date.now() });
      if (!result.busy) return { name, ...result };
      lastBusy = { name, owner: result.busy };
    }
    if (Date.now() >= deadline) {
      console.error(`✗ 槽位全被占用。最后一个持有者：${JSON.stringify(lastBusy)}`);
      process.exit(EXIT_BUSY);
    }
    await sleep(10_000);
  }
}

// ── web ────────────────────────────────────────────────────────────────────

async function webStart(opts) {
  const head = run("git", ["rev-parse", "HEAD"], { cwd: CHECKOUT });
  // 本检出已持有槽位且服务还活着：幂等返回（vite 直接伺服工作树，不必重启）
  const held = ownLocks("web-").find(({ owner }) => owner.servicePid && isAlive(owner.servicePid));
  if (held) {
    print({ ...held.owner, head, url: urlOf(held.owner.webPort), lock: held.lockDir });
    return;
  }

  const envFiles = readWebEnvFiles(CHECKOUT);
  const autoAuth = resolveAutoAuth(envFiles, process.env);
  const backend = resolveDevBackendMode(envFiles, process.env);
  // 7001 被占一律停掉（复用登录态要的就是这个 origin）。其余槽位：有锁 = 占用者是 dev-slot 起的，
  // 交给锁判活/回收；无锁且端口被占 = 别处手起的服务，跳过，不去停一个可能正在用的服务
  const dir = locksDir();
  const slots = webSlots(autoAuth).filter(
    (s) =>
      s.webPort === WEB_PORT_BASE ||
      existsSync(path.join(dir, `web-${s.webPort}`)) ||
      slotPorts(s, backend).every((p) => listenerPids(p).length === 0),
  );
  const byName = new Map(slots.map((s) => [`web-${s.webPort}`, s]));
  const got = await acquireAny([...byName.keys()], opts, opts.waitSec);
  const slot = byName.get(got.name);

  // 持锁后端口上的任何进程都是残留或手开的服务：停掉（含被回收锁留下的服务）
  const ports = slotPorts(slot, backend);
  await freePorts(ports);

  const log = path.join(got.lockDir, "dev.log");
  const fd = openSync(log, "w");
  const child = spawn("pnpm", ["dev"], {
    cwd: CHECKOUT,
    detached: true,
    stdio: ["ignore", fd, fd],
    env: {
      ...process.env,
      SIGLA_WEB_PORT: String(slot.webPort),
      SIGLA_API_PORT: String(slot.apiPort),
      SIGLA_BOT_PORT: String(slot.botPort),
      SIGLA_STRATEGY_PORT: String(slot.strategyPort),
      SIGLA_EXECUTION_PORT: String(slot.executionPort),
      SIGLA_DEV_BACKEND: backend,
    },
  });
  child.unref();
  const owner = {
    checkout: CHECKOUT,
    ticket: opts.ticket,
    acquiredAt: Date.now(),
    servicePid: child.pid,
    webPort: slot.webPort,
    ...(backend === "local"
      ? {
          apiPort: slot.apiPort,
          botPort: slot.botPort,
          strategyPort: slot.strategyPort,
          executionPort: slot.executionPort,
        }
      : {}),
    backend,
    autoAuth,
    log,
  };
  writeOwner(got.lockDir, owner);

  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    const webPid = listenerPids(slot.webPort)[0];
    const workerPorts = ports.filter((p) => p !== slot.webPort);
    if (webPid && workerPorts.every((p) => listenerPids(p).length > 0)) {
      const cwd = cwdOf(webPid);
      if (!isUnder(cwd, CHECKOUT)) {
        await stopService(owner);
        releaseLock(got.lockDir);
        fail(`:${slot.webPort} 上的进程不属于本检出（cwd=${cwd}），已放弃`);
      }
      break;
    }
    if (!isAlive(child.pid) || Date.now() > deadline) {
      const tail = readFileSync(log, "utf8").split("\n").slice(-30).join("\n");
      await stopService(owner);
      releaseLock(got.lockDir);
      fail(`dev server 没起来，日志末尾：\n${tail}`);
    }
    await sleep(1000);
  }
  print({ ...owner, head, url: urlOf(slot.webPort), lock: got.lockDir });
}

const urlOf = (port) => `http://localhost:${port}/en-US/trade/ETH`;

async function stopService(owner) {
  if (owner.ownsService === false) return;
  if (owner.servicePid) {
    try {
      process.kill(-owner.servicePid, "SIGTERM"); // detached → 自成进程组，整棵树一起停
    } catch {
      // 已退出
    }
  }
  const ports = [
    owner.webPort,
    owner.apiPort,
    owner.botPort,
    owner.strategyPort,
    owner.executionPort,
    owner.metroPort,
  ].filter(Boolean);
  // 进程组外逃的子进程（workerd 等）：只停本检出的
  const ours = ports.flatMap(listenerPids).filter((pid) => isUnder(cwdOf(pid), owner.checkout));
  killPids(ours, "SIGTERM");
  await sleep(1000);
  killPids(
    ports.flatMap(listenerPids).filter((pid) => isUnder(cwdOf(pid), owner.checkout)),
    "SIGKILL",
  );
}

/** 本检出持有的某类锁。 */
function ownLocks(prefix) {
  const dir = locksDir();
  return readdirSync(dir)
    .filter((name) => name.startsWith(prefix))
    .map((name) => ({
      name,
      lockDir: path.join(dir, name),
      owner: readOwner(path.join(dir, name)),
    }))
    .filter(({ owner }) => owner?.checkout === CHECKOUT);
}

async function stopMine(prefix) {
  const mine = ownLocks(prefix);
  for (const { name, lockDir, owner } of mine) {
    await stopService(owner);
    releaseLock(lockDir);
    console.log(`✓ 已释放 ${name}`);
  }
  if (mine.length === 0) console.log("本检出没有持有该类槽位");
}

// ── ios ────────────────────────────────────────────────────────────────────

/** 按名字解析 UDID（--sim 显式指定时用）。 */
function udidByName(name) {
  const line = run("xcrun", ["simctl", "list", "devices", "available"])
    .split("\n")
    .find((l) => l.includes(`${name} (`));
  const match = line && /([0-9A-F]{8}-(?:[0-9A-F]{4}-){3}[0-9A-F]{12})/.exec(line);
  if (!match) fail(`找不到可用模拟器：${name}`);
  return match[1];
}

/**
 * 未指定模拟器时的候选顺序：新 iOS runtime 优先（与日常开发机型一致），同 runtime 里 iPhone 17 优先。
 * devices 形如 simctl list -j 的扁平化 { name, udid, runtime }。
 */
export function rankSimulators(devices) {
  const version = (runtime) => (/iOS-(\d+)-(\d+)/.exec(runtime) ?? [0, 0, 0]).slice(1).map(Number);
  return devices
    .filter((d) => d.name.startsWith("iPhone"))
    .sort((a, b) => {
      const [am, an] = version(a.runtime);
      const [bm, bn] = version(b.runtime);
      if (am !== bm) return bm - am;
      if (an !== bn) return bn - an;
      return Number(b.name === "iPhone 17") - Number(a.name === "iPhone 17");
    })
    .map((d) => d.udid);
}

function bootedSimulators() {
  try {
    const { devices } = JSON.parse(run("xcrun", ["simctl", "list", "devices", "booted", "-j"]));
    return Object.entries(devices).flatMap(([runtime, list]) =>
      list.map((d) => ({ name: d.name, udid: d.udid, runtime })),
    );
  } catch {
    return [];
  }
}

/**
 * 正被活 agent-device session 驱动的模拟器 UDID。dev-slot 锁只管「谁往模拟器装壳」，
 * agent-device 自己的 session 锁是另一层：没用 dev-slot 的会话照样可能正驱动着它，
 * 此时装壳会把别人正在验的 App 换掉。`session list` 只列 daemon 内存里的活 session
 * （残留目录不会出现）；daemon 没起时会顺手拉起一个，空闲 5 分钟自退，可接受。
 */
function agentDeviceBusy() {
  const out = run("pnpm", ["exec", "agent-device", "session", "list", "--json"], { cwd: CHECKOUT });
  try {
    return new Map(JSON.parse(out).data.sessions.map((s) => [s.device_udid, s]));
  } catch {
    return new Map();
  }
}

/**
 * 拿一台模拟器：显式 --udid / --sim 只等那一台；都没给时在所有已 boot 的 iPhone 里挑一台
 * 既没有 dev-slot 锁、也没有活 agent-device session 的。都没 boot 就退回 iPhone 17（ios-sim.sh 会 boot）。
 */
async function acquireSimulator(opts) {
  const explicit = opts.udid ?? (opts.sim ? udidByName(opts.sim) : null);
  const dir = locksDir();
  const deadline = Date.now() + opts.waitSec * 1000;
  let lastBusy = null;
  for (;;) {
    const candidates = explicit ? [explicit] : rankSimulators(bootedSimulators());
    if (candidates.length === 0) candidates.push(udidByName("iPhone 17"));
    const sessions = agentDeviceBusy();
    for (const udid of candidates) {
      const session = sessions.get(udid);
      if (session) {
        lastBusy = `${udid} 正被 agent-device session "${session.name}" 驱动`;
        continue;
      }
      const result = tryAcquire(dir, `ios-sim-${udid}`, { ...opts, now: Date.now() });
      if (!result.busy) return { udid, ...result };
      lastBusy = `${udid} 被 ${result.busy?.ticket ?? "?"}（${result.busy?.checkout ?? "?"}）持有`;
    }
    if (Date.now() >= deadline) {
      console.error(
        `✗ 没有空闲模拟器。最后一个占用：${lastBusy}。` +
          "自己的 session 先 agent-device close；别人的就等或再 boot 一台，别 close 别人的 session。",
      );
      process.exit(EXIT_BUSY);
    }
    await sleep(10_000);
  }
}

async function iosStart(opts) {
  const { udid, ...got } = await acquireSimulator(opts);
  const args = ["-C", "apps/mobile", opts.build ? "ios:build" : "ios"];
  if (opts.clear) args.push("--clear");
  // ios-sim.sh：按 UDID 选机、只复用本检出的 metro、无条件装本检出的壳
  const result = spawnSync("pnpm", args, {
    cwd: CHECKOUT,
    // 本检出有活着的本地后端栈就把四个 Worker 的端口注入 mobile（含 execution，不再手配 .env.local）；`.env.local` 里手填的值被它盖过
    env: { ...process.env, ...mobileStackEnv(liveLocalStack()), SIM_UDID: udid },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    // 默认 1 MiB：一次全量 xcodebuild 的输出就超（SIGLA-1495 实测 1,056,484 B），超了 pnpm 被杀、xcodebuild 成孤儿
    maxBuffer: 256 * 1024 * 1024,
  });
  process.stderr.write(result.stdout ?? "");
  const metroPort = Number(/metro :(\d+)/.exec(result.stdout ?? "")?.[1]);
  if (result.status !== 0 || !metroPort) {
    releaseLock(got.lockDir);
    fail("pnpm ios 失败，已释放锁");
  }
  const owner = {
    checkout: CHECKOUT,
    ticket: opts.ticket,
    acquiredAt: Date.now(),
    servicePid: listenerPids(metroPort)[0],
    // 复用了本检出已在跑的 metro（可能是大佬或别的会话起的）就不归我们管，stop 时不能停它
    ownsService: /后台拉起 metro/.test(result.stdout ?? ""),
    udid,
    metroPort,
  };
  writeOwner(got.lockDir, owner);
  print({ ...owner, lock: got.lockDir });
}

// ── status ─────────────────────────────────────────────────────────────────

function status() {
  const dir = locksDir();
  const now = Date.now();
  for (const name of readdirSync(dir).filter((n) => !n.startsWith("."))) {
    const owner = readOwner(path.join(dir, name));
    const stale = isStale(owner, {
      isAlive,
      now,
      maxAgeMs: DEFAULT_MAX_AGE_MIN * 60_000,
    });
    const age = owner ? Math.round((now - owner.acquiredAt) / 60_000) : "?";
    console.log(
      `${stale ? "残留" : "占用"} ${name} · ${owner?.ticket ?? "-"} · ${owner?.checkout ?? "?"} · ${age} 分钟`,
    );
  }
}

// ── CLI ────────────────────────────────────────────────────────────────────

function print(value) {
  console.log(JSON.stringify(value));
}

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function parseFlags(argv) {
  const flags = { waitSec: 0, maxAgeMs: DEFAULT_MAX_AGE_MIN * 60_000 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--ticket") flags.ticket = next();
    else if (arg === "--wait") flags.waitSec = Number(next());
    else if (arg === "--max-age") flags.maxAgeMs = Number(next()) * 60_000;
    else if (arg === "--udid") flags.udid = next();
    else if (arg === "--sim") flags.sim = next();
    else if (arg === "--build") flags.build = true;
    else if (arg === "--clear") flags.clear = true;
    else fail(`未知参数：${arg}`);
  }
  return flags;
}

async function selfTest() {
  const cases = [];
  const check = (name, got, expect) =>
    cases.push({ name, ok: JSON.stringify(got) === JSON.stringify(expect), got, expect });

  check("parseEnv 去注释与引号", parseEnv('# c\nA=1\nB="x y"\nexport C=2 # tail\n\nbad line'), {
    A: "1",
    B: "x y",
    C: "2",
  });
  check(
    "进程环境优先",
    resolveAutoAuth({ ".env.local": { DEV_AUTO_AUTH: "1" } }, { DEV_AUTO_AUTH: "0" }),
    false,
  );
  check(
    "development.local 压过 .env.local",
    resolveAutoAuth(
      { ".env.development.local": { DEV_AUTO_AUTH: "1" }, ".env.local": { DEV_AUTO_AUTH: "0" } },
      {},
    ),
    true,
  );
  check("未设 = 关", resolveAutoAuth({}, {}), false);
  check("=0 只有 7001", webSlots(false), [
    { webPort: 7001, apiPort: 8787, botPort: 8887, strategyPort: 8987, executionPort: 9087 },
  ]);
  check("=1 多槽成组", webSlots(true).slice(0, 2), [
    { webPort: 7001, apiPort: 8787, botPort: 8887, strategyPort: 8987, executionPort: 9087 },
    { webPort: 7002, apiPort: 8788, botPort: 8888, strategyPort: 8988, executionPort: 9088 },
  ]);
  check(
    "Bot 段不撞 API 段",
    webSlots(true).some((a) => webSlots(true).some((b) => a.botPort === b.apiPort)),
    false,
  );
  check(
    "strategy 段不撞 API / Bot 段",
    webSlots(true).some((a) =>
      webSlots(true).some((b) => a.strategyPort === b.apiPort || a.strategyPort === b.botPort),
    ),
    false,
  );
  check("remote 只听 web", slotPorts(webSlots(true)[1], "remote"), [7002]);
  check(
    "execution 段不撞 API / Bot / strategy 段",
    webSlots(true).some((a) =>
      webSlots(true).some(
        (b) =>
          a.executionPort === b.apiPort ||
          a.executionPort === b.botPort ||
          a.executionPort === b.strategyPort,
      ),
    ),
    false,
  );
  check(
    "local 听 web + API + Bot + strategy + execution",
    slotPorts(webSlots(true)[1], "local"),
    [7002, 8788, 8888, 8988, 9088],
  );
  check("无本地栈不注入", mobileStackEnv(null), {});
  check("远端栈不注入", mobileStackEnv({ webPort: 7001, backend: "remote" }), {});
  check(
    "本地栈注入四个 origin（含 execution）",
    mobileStackEnv({ apiPort: 8788, botPort: 8888, strategyPort: 8988, executionPort: 9088 }),
    {
      EXPO_PUBLIC_SIGLA_API_BASE_URL: "http://127.0.0.1:8788",
      EXPO_PUBLIC_SIGLA_BOT_BASE_URL: "http://127.0.0.1:8888",
      EXPO_PUBLIC_SIGLA_STRATEGY_BASE_URL: "http://127.0.0.1:8988",
      EXPO_PUBLIC_SIGLA_EXECUTION_BASE_URL: "http://127.0.0.1:9088",
    },
  );
  check("SIGLA_DEV_BACKEND 未设 = remote", resolveDevBackendMode({}, {}), "remote");
  check(
    "SIGLA_DEV_BACKEND 进程环境优先",
    resolveDevBackendMode(
      { ".env.local": { SIGLA_DEV_BACKEND: "local" } },
      { SIGLA_DEV_BACKEND: "remote" },
    ),
    "remote",
  );
  check(
    "SIGLA_DEV_BACKEND 打错值即炸",
    (() => {
      try {
        resolveDevBackendMode({ ".env.local": { SIGLA_DEV_BACKEND: "staging" } }, {});
        return "no-throw";
      } catch {
        return "throw";
      }
    })(),
    "throw",
  );
  const alive = () => true;
  const dead = () => false;
  check(
    "刚拿锁未起服务 = 有效",
    isStale({ acquiredAt: 0 }, { isAlive: dead, now: 1, maxAgeMs: 10 }),
    false,
  );
  check(
    "服务死了 = 残留",
    isStale({ acquiredAt: 0, servicePid: 1 }, { isAlive: dead, now: 1, maxAgeMs: 10 }),
    true,
  );
  check(
    "超龄 = 残留",
    isStale({ acquiredAt: 0, servicePid: 1 }, { isAlive: alive, now: 11, maxAgeMs: 10 }),
    true,
  );
  check("owner 损坏 = 残留", isStale(null, { isAlive: alive, now: 0, maxAgeMs: 10 }), true);
  check("isUnder 不吃前缀同名目录", isUnder("/a/bc", "/a/b"), false);
  check(
    "模拟器排序：新 runtime 优先、同 runtime iPhone 17 优先、非 iPhone 排除",
    rankSimulators([
      { name: "iPhone 16 Pro", udid: "A", runtime: "com.apple.CoreSimulator.SimRuntime.iOS-18-4" },
      { name: "iPhone 17 Pro", udid: "B", runtime: "com.apple.CoreSimulator.SimRuntime.iOS-26-5" },
      { name: "iPhone 17", udid: "C", runtime: "com.apple.CoreSimulator.SimRuntime.iOS-26-5" },
      { name: "iPad Air", udid: "D", runtime: "com.apple.CoreSimulator.SimRuntime.iOS-26-5" },
    ]),
    ["C", "B", "A"],
  );

  const tmp = mkdtempSync(path.join(os.tmpdir(), "dev-slot-"));
  const lockOpts = { ticket: "T", maxAgeMs: 10 };
  const first = tryAcquire(tmp, "web-7001", { ...lockOpts, now: 0 });
  check("首次拿锁成功", Boolean(first.lockDir) && !first.busy, true);
  writeOwner(first.lockDir, { checkout: "/other", acquiredAt: 0, servicePid: 1 });
  check(
    "别人的活锁 = busy",
    Boolean(tryAcquire(tmp, "web-7001", { ...lockOpts, now: 1, isAliveFn: alive }).busy),
    true,
  );
  const reclaim = tryAcquire(tmp, "web-7001", { ...lockOpts, now: 1, isAliveFn: dead });
  check("别人的死锁被回收", reclaim.reclaimed?.checkout, "/other");
  check("回收后归本检出", readOwner(path.join(tmp, "web-7001")).checkout, CHECKOUT);
  check("本检出重入 = mine", tryAcquire(tmp, "web-7001", { ...lockOpts, now: 2 }).mine, true);
  rmSync(tmp, { recursive: true, force: true });

  // 并发竞争：8 个不同检出同时抢同一把锁，只能有 1 个拿到（曾因 mkdir→写 owner 空窗双持）
  const raceDir = mkdtempSync(path.join(os.tmpdir(), "dev-slot-race-"));
  const self = fileURLToPath(import.meta.url);
  const results = await Promise.all(
    Array.from(
      { length: 8 },
      (_, i) =>
        new Promise((resolve) => {
          const child = spawn(process.execPath, [self, "__race", raceDir], {
            env: { ...process.env, DEV_SLOT_FAKE_CHECKOUT: `/race/${i}` },
          });
          let out = "";
          child.stdout.on("data", (chunk) => (out += chunk));
          child.on("close", () => resolve(out.trim()));
        }),
    ),
  );
  check("8 路并发只有 1 个拿到锁", results.filter((r) => r === "got").length, 1);
  rmSync(raceDir, { recursive: true, force: true });

  let failed = 0;
  for (const c of cases) {
    if (!c.ok) failed++;
    console.log(
      `${c.ok ? "✅" : "❌"} ${c.name}${c.ok ? "" : ` — 期望 ${JSON.stringify(c.expect)}，实得 ${JSON.stringify(c.got)}`}`,
    );
  }
  if (failed > 0) {
    console.error(`\n${failed} 条 self-test 失败`);
    process.exit(1);
  }
  console.log("\nself-test 全通过");
}

async function main() {
  const [target, action, ...rest] = process.argv.slice(2);
  if (target === "--self-test") return selfTest();
  if (target === "__race") {
    const result = tryAcquire(action, "web-7001", { maxAgeMs: 60_000 });
    return console.log(result.busy ? "busy" : "got");
  }
  if (target === "status") return status();
  const flags = parseFlags(rest);
  if (target === "web" && action === "start") return webStart(flags);
  if (target === "web" && action === "stop") return stopMine("web-");
  if (target === "ios" && action === "start") return iosStart(flags);
  if (target === "ios" && action === "stop") return stopMine("ios-sim-");
  fail("用法：dev-slot.mjs <web|ios> <start|stop> [flags] | status | --self-test");
}

await main();
