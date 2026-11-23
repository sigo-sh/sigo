// SIGLA-661 列表虚拟化 before/after 采集入口。
//
// 一次调用 = 一个（变体 × 场景）格子：注入 TouchProbe 冷启动 → 跑该场景的滚动 .ad → 拉逐帧样本
// → 按 SIGLA-609 协议出 hitch 报告 → 逐 artifact 立即算 SHA256 写 manifest。
//
// 🔒 继承 SIGLA-609 的四条协议，一条不改：
//   ① 交互计时以原生触摸时间戳为起点（TouchProbe 钩 UIApplication sendEvent 的 UITouch.timestamp），
//      不认 onPress / rAF / 驱动器等待时间。本入口量的是滚动的逐帧健康度，不声称交互延迟 P95；
//      要出交互延迟仍走 README 的录像 + calibrate.py + visible-response.py 那条路。
//   ② hitch 绑当时系统刷新率：analyze-frame-hitches.mjs 由每帧的 targetTimestamp 推导刷新间隔，
//      不假设 60/120Hz；逐帧样本不足时它会抛错，该轮作废，不外推。
//   ③ 每个 raw artifact 采集后立即算 SHA256 写 manifest。
//   ④ 计时轮不与重型 profiler 叠跑——本入口不接 WorkloadProbe / Tracing，也不接受 --profile。
//
// Release 口径 = `dev=false, minify=true` 的 production bundle（经 9898 改写 manifest 得到，
// 与 SIGLA-577/578/580 同一条诊断 bundle 路径）。native 侧仍是 dev-client：PerpMarketsTab 那轮
// 必须吃 9898 的 1200 tick 固定时间线，而 native Release 吃内嵌 bundle、无法重定向。
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { summarizeFrameHitches } from "./analyze-frame-hitches.mjs";
import { connect } from "./cdp.mjs";

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../..");
const APP = "pro.sigla.mobile.testnet";
// 探针安装前的等待：启动到装上钩子之间留的余量。改这里就够，下面的等待与 manifest 都引用它。
const PROBE_DELAY_SECONDS = 5;

const SCENARIOS = {
  vault: { script: "list-scroll-vault.ad", timeline: false },
  "perp-markets": { script: "list-scroll-perp-markets.ad", timeline: true },
  preferences: { script: "list-scroll-preferences.ad", timeline: false },
};

const argument = (name) =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);

const output = process.argv[2];
const scenarioName = argument("scenario");
const variant = argument("variant");
const probeWindowSeconds = Number(argument("window") ?? 95);
if (!output || !scenarioName || !variant)
  throw new Error(
    "用法: node list-virtualization.mjs <evidence directory> --scenario=<vault|perp-markets|preferences> --variant=<id> [--window=95]",
  );
const scenario = SCENARIOS[scenarioName];
if (!scenario) throw new Error(`未知场景: ${scenarioName}`);
if (process.argv.includes("--profile"))
  throw new Error("协议第 4 条：计时轮不与重型 profiler 叠跑，本入口不接 --profile");

const dylib = process.env.SIGLA_TOUCH_DYLIB;
if (!dylib) throw new Error("需要 SIGLA_TOUCH_DYLIB 指向已签名的 TouchProbe.dylib");
const device = process.env.SIGLA_PERF_DEVICE ?? "iPhone 17";

// 8081 的 Metro 必须属于本 checkout，否则量到的是别的分支的 bundle。
const metroPid = execFileSync("lsof", ["-nP", "-iTCP:8081", "-sTCP:LISTEN", "-t"], {
  encoding: "utf8",
}).trim();
const metroCwd = execFileSync("lsof", ["-a", "-p", metroPid, "-d", "cwd", "-Fn"], {
  encoding: "utf8",
});
if (!metroCwd.includes(`n${root}/apps/mobile\n`)) throw new Error("8081 Metro 不属于本 checkout");

const gitStatus = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const digest = (buffer) => createHash("sha256").update(buffer).digest("hex");
const artifacts = {};
// App 没在跑时 simctl terminate 以 3 退出；收尾路径不该因此掩盖真正的失败原因。
function terminateApp() {
  try {
    execFileSync("xcrun", ["simctl", "terminate", "booted", APP], { stdio: "ignore" });
  } catch {
    /* 本来就没跑 */
  }
}
async function record(name, file, buffer) {
  await writeFile(file, buffer);
  // 协议第 3 条：采集后立即算 SHA256，不等收尾统一补。
  artifacts[name] = { path: path.relative(output, file), sha256: digest(buffer) };
}

await mkdir(output, { recursive: true });

const children = new Set();
let server;
process.once("SIGINT", () => {
  for (const child of children) child.kill("SIGTERM");
});

try {
  // 回放服务拥有 9898：既改写 manifest 指向 production bundle，也在需要时喂固定行情时间线。
  server = spawn(process.execPath, [path.join(directory, "server.mjs")], {
    cwd: root,
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.add(server);
  await new Promise((resolve, reject) => {
    server.stdout.once("data", resolve);
    server.once("error", reject);
    server.once("exit", (code) => reject(new Error(`回放服务启动失败 ${code}`)));
  });

  terminateApp();
  await delay(1000);
  const launchedAt = Date.now();
  execFileSync("xcrun", ["simctl", "launch", "booted", APP], {
    env: {
      ...process.env,
      SIMCTL_CHILD_DYLD_INSERT_LIBRARIES: dylib,
      // 默认 5s/45s 是给手动触摸校准用的；脚本化场景要先导航再做手势，45 秒在手势前就耗尽。
      SIMCTL_CHILD_SIGLA_TOUCH_PROBE_DELAY_SECONDS: String(PROBE_DELAY_SECONDS),
      SIMCTL_CHILD_SIGLA_TOUCH_PROBE_WINDOW_SECONDS: String(probeWindowSeconds),
    },
    stdio: "ignore",
  });
  await delay(3000);
  execFileSync("xcrun", [
    "simctl",
    "openurl",
    "booted",
    "sigla-testnet://expo-development-client/?url=http%3A%2F%2Flocalhost%3A9898",
  ]);
  // 以 Hermes 真正可连为准，不能用固定等待把没启动的 App 误判成数据没来。
  let hermesReady = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    const cdp = await connect().catch(() => undefined);
    if (cdp) {
      cdp.close();
      hermesReady = true;
      break;
    }
    await delay(1000);
  }
  if (!hermesReady) throw new Error("回放 bundle 启动后仍未找到 Sigla Hermes");

  let fixtureIdentity;
  if (scenario.timeline) {
    // AC：PerpMarketsTab 那轮复用 run.mjs 的 1200 tick / 100ms 固定时间线，
    // 让 before/after 落在同一条行情上而不是不同时刻的真实波动上。
    const started = await fetch(`http://localhost:9898/start?market=${scenarioName}`, {
      method: "POST",
    });
    fixtureIdentity = await started.json();
  }

  const prefix = path.resolve(output, `${variant}.${scenarioName}`);
  await new Promise((resolve, reject) => {
    const child = spawn(
      "pnpm",
      [
        "exec",
        "agent-device",
        "replay",
        path.join(directory, scenario.script),
        "--device",
        device,
        "-e",
        `EVIDENCE=${prefix}`,
      ],
      { cwd: root, stdio: ["ignore", "inherit", "inherit"] },
    );
    children.add(child);
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`replay exit ${code}`)),
    );
  });

  // 截图是"手势真的推走了列表"的唯一证据，同属 raw artifact，照协议第 3 条一并算校验和。
  for (const suffix of ["settled", "deep", "scrolled"]) {
    const file = `${prefix}-${suffix}.png`;
    const bytes = await readFile(file).catch(() => undefined);
    if (bytes)
      artifacts[`screenshot:${suffix}`] = { path: path.basename(file), sha256: digest(bytes) };
  }

  // 探针在 delay + window 后才把逐帧样本一次性落盘；早拉只会拿到触摸行。
  const readyAt = launchedAt + (PROBE_DELAY_SECONDS + probeWindowSeconds + 3) * 1000;
  const remaining = readyAt - Date.now();
  if (remaining > 0) await delay(remaining);

  const container = execFileSync("xcrun", ["simctl", "get_app_container", "booted", APP, "data"], {
    encoding: "utf8",
  }).trim();
  const trace = await readFile(path.join(container, "Documents/sigla-native-touch.ndjson"));
  await record("nativeTouchTrace", `${prefix}-touch.ndjson`, trace);

  const records = trace
    .toString("utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  // 样本不足时 summarizeFrameHitches 自己抛错 ⇒ 该轮作废，绝不外推补齐。
  const hitches = summarizeFrameHitches(records, 1000);
  await record(
    "frameHitchReport",
    `${prefix}-hitches.json`,
    Buffer.from(`${JSON.stringify(hitches, null, 2)}\n`),
  );

  // 真正跑起来的那份 JS：向 9898 要 manifest，用它给 App 的那条 launchAsset URL 原样再取一次。
  // 🔴 不能手拼 URL——Metro 的 bundle 路径带 workspace 前缀和一串 transform 参数，拼错时它回的是
  // 一个 6KB 的 UnableToResolveError JSON，而且四个变体拼错得一模一样，校验和会安静地全部相同。
  const manifestResponse = await fetch("http://localhost:9898/", {
    headers: { "expo-platform": "ios", accept: "application/expo+json" },
  });
  const bundleUrl = (await manifestResponse.json()).launchAsset.url;
  const bundle = Buffer.from(await (await fetch(bundleUrl)).arrayBuffer());
  if (bundle.byteLength < 1024 * 1024 || bundle.subarray(0, 1).toString() === "{")
    throw new Error(`${bundleUrl} 返回的不是 bundle（${bundle.byteLength} 字节）`);
  const lock = await readFile(path.join(root, "pnpm-lock.yaml"));
  // 变体开关只存在于 SIGLA-661 的 spike 分支；develop 上没有这个文件，照记 undefined 即可。
  const perfListSwitch = await readFile(
    path.join(root, "apps/mobile/src/ui/perf-list/PerfList.tsx"),
    "utf8",
  ).catch(() => undefined);

  const manifest = {
    schemaVersion: 1,
    ticket: "SIGLA-661",
    variant,
    scenario: scenarioName,
    // 🔴 不是 native Release：诊断 bundle 是 dev-client + dev=false/minify=true 的 production JS。
    build: { native: "dev-client", bundle: "production", dev: false, minify: true },
    source: sourceSha,
    workingTreeClean: gitStatus.trim() === "",
    workingTreeEntries: gitStatus.trim() === "" ? [] : gitStatus.trim().split("\n"),
    // 注释里也带 `./variants/`，只认真正的 re-export 那一行。
    perfListSwitch: perfListSwitch?.split("\n").find((line) => line.startsWith("export {")),
    device,
    bootedDevices: JSON.parse(
      execFileSync("xcrun", ["simctl", "list", "devices", "booted", "-j"], { encoding: "utf8" }),
    ).devices,
    xcode: execFileSync("xcodebuild", ["-version"], { encoding: "utf8" }).trim(),
    node: process.version,
    pnpm: execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(),
    agentDevice: execFileSync("pnpm", ["exec", "agent-device", "--version"], {
      cwd: root,
      encoding: "utf8",
    }).trim(),
    fixtureIdentity,
    probe: { delaySeconds: PROBE_DELAY_SECONDS, windowSeconds: probeWindowSeconds },
    scrollScript: scenario.script,
    productionBundleUrl: bundleUrl,
    productionBundleSha256: digest(bundle),
    productionBundleBytes: bundle.byteLength,
    lockSha256: digest(lock),
    artifacts,
    limitation:
      "CADisplayLink 回调间隔是原生主线程帧调度样本，不等同 GPU 实际呈现；productionBundleSha256 是 Metro 直出的 minified JS，不是 Hermes 字节码。",
  };
  const manifestPath = `${prefix}-manifest.json`;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(
    `${JSON.stringify({
      variant,
      scenario: scenarioName,
      manifest: manifestPath,
      touchWindows: hitches.touchWindows.length,
      refreshIntervalMs: hitches.touchWindows.map((w) => w.refreshIntervalMs),
      hitchCount: hitches.touchWindows.map((w) => w.hitchCount),
      maxFrameIntervalMs: hitches.touchWindows.map((w) => w.maxFrameIntervalMs),
    })}\n`,
  );
} finally {
  for (const child of children) child.kill("SIGTERM");
  terminateApp();
}
