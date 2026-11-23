#!/usr/bin/env node
// deploy.mjs — 发布管线的托管 runner 段（ADR-0318 §4 / ADR-0334 §2 release job）：只上传、确认、回退，不装仓库依赖。
//
//   node scripts/release/deploy.mjs --network <testnet|mainnet> --dir <artifact> --trusted-src <dir> --sha <sha> --release <id>
//       --trusted-src                    托管 runner 自己从 GitHub checkout 的被发布提交（只含 apps/*/wrangler.jsonc 与迁移目录）
//       [--drill-confirm-fail <app>]     演练：该 Worker 上线后强制判「确认失败」，验证整次回退（也可用 env RELEASE_DRILL_CONFIRM_FAIL）
//       [--canary]                       渐进部署（mainnet 恒开；testnet 只为演练，默认 100%）：分档与判据见 canary.mjs
//       [--observe-minutes <n>]          只 testnet 演练：缩短观察窗（mainnet 一律用 release.targets.json 的值）
//       [--drill-canary-breach <判据>[@<档>]]  只 testnet 演练：该档观察窗注入判据越线（也可用 env RELEASE_DRILL_CANARY_BREACH）
//       [--allow-do-lifecycle]           mainnet：放行 DO 生命周期变更的 Worker 走 `wrangler deploy`（不可渐进，ADR-0318 §4.3）
//       [--accept-insufficient]          渐进：观察窗到上限仍样本不足时人工放行（缺省 = 停在当前档，见 canary.mjs）
//   node scripts/release/deploy.mjs --self-test
//
// 顺序（每步一个门，任一步失败 → 已上线的 Worker 按反序回到上一条成功 Deployment 的版本，Deployment 记 failure，发飞书）：
//   1. D1 expand 迁移（全部库；迁移文件首行 `-- phase:` 分相，migrate.mjs）；apply 前逐库比对远端 migrations 表（旧历史 /
//      contract 编号早于 expand 即拒，migrate.mjs assertMigrationHistory）；
//   2. 按 order.mjs 逆拓扑逐个 Worker：`npx wrangler@<锁定版本> versions upload <bundle> --no-bundle --var SIGLA_RELEASE:<id>`
//      （有上一次成功发布且其序号 < 本次再加 `--var SIGLA_PREV_RELEASE:<它的 id>`：最低客户端版本闸的 web 线，ADR-0319 §6；
//       该网最近成功发布序号 > 本次 = 旧 release 后到，前置闸拒发）
//      → `versions deploy <id>@100%`；有待应用 DO migration（versions upload 拒）改走 `wrangler deploy`（ADR-0318 §4.3）；
//      首次发布的新 Worker 还没有脚本版本，`versions upload` 同样会拒，也改走 `wrangler deploy` 创建并上线（4xx 基线与 deployments 404
//      都按「无 active 版本」处理，见 confirm.mjs / uploadFallbackFor 的自测）；
//      然后轮询探针到回出新 version id + release，再用 CF API 核 active deployment，超时（release.targets.json）= 失败；
//   3. web（前端壳，排在最后）同样上传确认，探针只比 release；
//   4. D1 contract 迁移（全部 Worker + web 确认之后；失败不回退 Worker，发飞书并标红）、冒烟（SIG-44 已部署冒烟未接进发布 runner，summary 标出跳过）；
//   5. GitHub Deployment 记 success，payload 记每个 Worker 的 version id 与每库迁移级别 `d1`（手动回退据此拦越过 contract）。
//
// 渐进模式（--canary，ADR-0318 §5）把第 2 步换成分档：全部可渐进 Worker 按序上传并切 `<新>@10% <旧>@90%`（CF API 核拆分）→
// 观察窗（Sentry 判据，canary.mjs / sentry-metrics.mjs）→ 按序 50% → 观察窗 → 按序 100%（同步 triggers、探针确认）→ web 100%。
// 任一档失败或判据越线 → 同一套反序回退。观察窗到上限仍样本不足 → 停在当前档（不回退、Deployment 记 error、飞书），由人 dispatch
// 回退（action=rollback）或带 accept_insufficient 重发；重发时 active 仍是上次停档的拆分，旧版本取上一条成功 Deployment 的版本。
// 判据凭据 SENTRY_RELEASE_READ_TOKEN：mainnet 缺即拒发；testnet 演练缺则判据记「无凭据不作数」。SLO 告警基线在发布开始时取一次。
//
// 🔒 本脚本从受信分支（develop）的 checkout 跑：目标与顺序用受信脚本 + 受信 release.targets.json 解析，artifact 的 manifest 只当数据
// （wrangler 版本须精确 semver、入口须在 bundle/ 下、顺序须与受信解析一致）。产物里的 wrangler.jsonc（Worker 名 / vars / bindings /
// routes 全来自它）与 D1 迁移文件（拿 CF token 执行）须与托管 runner 自己 checkout 的被发布提交逐字节一致（checkTrustedFiles，
// ADR-0364，SIG-46 review G6）：自建 runner 被攻破也改不了部署目标与迁移 SQL。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  canaryPhases,
  criteriaRows,
  judgeWindow,
  observeWindow,
  parseDrill,
  readCanarySpec,
  splitArgs,
} from "./canary.mjs";
import {
  activeSplit,
  activeVersion,
  isPendingDoMigration,
  isWorkerMissing,
  parseDeployVersionId,
  parseUploadVersionId,
  waitForActive,
  waitForProbe,
} from "./confirm.mjs";
import { latestSuccess, recordDeployment } from "./deployments.mjs";
import {
  argOf,
  assertSemver,
  envArgs,
  feishu,
  main,
  readJsonc,
  requireNetwork,
  runUrl,
  selfTester,
  summary,
  UsageError,
} from "./lib.mjs";
import {
  applyMigrations,
  assertMigrationHistory,
  migrationCommands,
  migrationLevels,
} from "./migrate.mjs";
import { releaseOrder } from "./order.mjs";
import { executeRollback, rollbackPlan, rollbackRows } from "./rollback.mjs";
import { collectWindow, fetchFiringSlo, sentryClient } from "./sentry-metrics.mjs";
import { loadTargets, sectionOf } from "./targets.mjs";

/** 日志里抹掉邮箱（wrangler 的部署列表带 author_email，不进公开日志）。 */
export function redact(text) {
  return text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g, "<email>");
}

/** 校验 artifact manifest（数据）与这次发布的参数、受信顺序一致。 */
export function checkManifest(manifest, { network, sha, release, order }) {
  const errors = [];
  if (manifest.network !== network)
    errors.push(`manifest.network=${manifest.network} ≠ ${network}`);
  if (manifest.sha !== sha) errors.push(`manifest.sha=${manifest.sha} ≠ ${sha}`);
  if (String(manifest.release) !== String(release))
    errors.push(`manifest.release=${manifest.release} ≠ ${release}`);
  if ((manifest.order ?? []).join() !== order.join()) {
    errors.push(
      `产物的发布顺序 ${manifest.order?.join(" → ")} ≠ 受信解析 ${order.join(" → ")}（目标集或依赖图变了：从 develop 重新发布）`,
    );
  }
  for (const app of order) {
    const entry = manifest.apps?.[app];
    if (!entry) {
      errors.push(`manifest 缺 ${app}`);
      continue;
    }
    try {
      assertSemver(entry.wrangler);
    } catch (error) {
      errors.push(`${app}：${error.message}`);
    }
    if (!/^bundle\/[\w.-]+\.js$/.test(entry.entry ?? ""))
      errors.push(`${app}：入口 ${entry.entry} 不在 bundle/ 下`);
  }
  return errors;
}

/**
 * 产物里受信敏感的文件与托管 runner checkout 的被发布提交逐字节比对：每个 app 的 wrangler.jsonc，以及受信配置该网段声明的
 * D1 迁移目录（顶层 .sql，多 / 少 / 改都算）。
 * @returns {string[]} 违规描述
 */
export function checkTrustedFiles(artifactDir, trustedDir, apps, network) {
  const errors = [];
  const same = (a, b) =>
    fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));
  const sqlOf = (dir) =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir)
          .filter((n) => n.endsWith(".sql"))
          .sort()
      : [];
  for (const app of apps) {
    const artifactApp = path.join(artifactDir, app);
    const trustedApp = path.join(trustedDir, "apps", app);
    if (!same(path.join(artifactApp, "wrangler.jsonc"), path.join(trustedApp, "wrangler.jsonc"))) {
      errors.push(`${app}：产物 wrangler.jsonc 与被发布提交（受信 checkout）不一致`);
      continue;
    }
    const section = sectionOf(readJsonc(path.join(trustedApp, "wrangler.jsonc")), network);
    for (const db of section?.d1_databases ?? []) {
      if (!db.migrations_dir) continue;
      const trusted = path.resolve(trustedApp, db.migrations_dir);
      const rel = path.relative(trustedApp, trusted);
      const artifact = path.join(artifactApp, rel);
      const want = sqlOf(trusted);
      const got = sqlOf(artifact);
      if (want.join() !== got.join()) {
        errors.push(`${app}：产物迁移目录 ${rel} 的文件集与被发布提交不一致`);
        continue;
      }
      for (const name of want)
        if (!same(path.join(artifact, name), path.join(trusted, name)))
          errors.push(`${app}：产物迁移 ${rel}/${name} 与被发布提交不一致`);
    }
  }
  return errors;
}

function wrangler(version, args, cwd) {
  const result = spawnSync("npx", ["--yes", `wrangler@${version}`, ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" },
  });
  const output = redact(`${result.stdout ?? ""}${result.stderr ?? ""}`);
  process.stdout.write(output);
  if (result.status !== 0) {
    const error = new Error(`wrangler ${args[0]} ${args[1] ?? ""} 退出 ${result.status}`);
    error.output = output;
    throw error;
  }
  return output;
}

/**
 * versions upload 刚返回，CF API 偶尔读不到这个版本（code 100146「requested Worker version could not be found」，
 * 实测上传 1s 内 deploy 命中；版本随后可读）——读后写延迟，非真缺失。仅对该 code 退避重试，其它错误原样抛。
 */
export function isVersionNotYetVisible(text) {
  return /\[code: 100146\]/.test(text);
}

export function retryOnVersionLag(run, { attempts = 6, delayMs = 5000, sleep = sleepSync } = {}) {
  for (let i = 1; ; i++) {
    try {
      return run();
    } catch (error) {
      if (i >= attempts || !isVersionNotYetVisible(error.output ?? "")) throw error;
      console.log(
        `↪ 新版本 CF 侧暂未可见（100146），${delayMs / 1000}s 后重试 ${i}/${attempts - 1}`,
      );
      sleep(delayMs);
    }
  }
}

function noSleep() {
  return undefined;
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * 注入 Worker 的发布变量：`SIGLA_RELEASE` = 本次序号；`SIGLA_PREV_RELEASE` = 上一次成功发布的序号（最低客户端版本闸的 web 线，
 * ADR-0319 §6：当前与上一版 web 可用。序号是 GitHub run id、不连续，Worker 自己算不出「上一版」）。没有上一次成功发布、或它不小于本次（旧 release 后到）就不注入。
 * @param {string} release
 * @param {unknown} previousRelease
 */
export function releaseVarArgs(release, previousRelease) {
  const args = ["--var", `SIGLA_RELEASE:${release}`];
  if (/^\d+$/.test(String(previousRelease ?? "")) && compareRelease(previousRelease, release) < 0)
    args.push("--var", `SIGLA_PREV_RELEASE:${previousRelease}`);
  return args;
}

/** 发布序号（GitHub run id，纯数字串）比大小：先比位数再比字典序，不经 Number（不受 2^53 精度影响）。 */
export function compareRelease(a, b) {
  const x = String(a);
  const y = String(b);
  if (x.length !== y.length) return x.length - y.length;
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * 发布前置闸：该网最近成功发布的序号大于本次 = 有更新的发布已上线（手动 dispatch 补推先完成、正在跑的 CI 发布后到）。
 * 放行会把线上代码回退到更旧的提交，且 web 线（SIGLA_PREV_RELEASE）高过本次 web、全部 web 用户 426（ADR-0364，SIG-46 review R1）。
 * 同号（同一 run 重跑）放行。
 * @returns {string | null} 拒发原因
 */
export function staleReleaseError(release, previousRelease) {
  if (!/^\d+$/.test(String(previousRelease ?? ""))) return null;
  if (compareRelease(previousRelease, release) <= 0) return null;
  return `该网已上线更新的发布 release ${previousRelease}（> 本次 ${release}）：旧 release 后到，拒发（防代码回退与 web 线高过本次 web）。要发这个提交请重新 dispatch 拿新序号`;
}

/** 发布消息与 wrangler 公共参数。 */
function shipContext({ network, release, previousRelease, sha, cwd, wranglerVersion, entry }) {
  const message = `release ${release} @ ${sha.slice(0, 12)}`;
  const common = [
    entry,
    "--no-bundle",
    "--config",
    "wrangler.jsonc",
    ...releaseVarArgs(release, previousRelease),
    "--tag",
    `r${release}`,
    "--message",
    message,
    ...envArgs(network),
  ];
  return { network, message, common, cwd, wranglerVersion };
}

/**
 * `versions upload` 被拒后的处置：首次发布的新 Worker → `create`（deploy 创建并上线）；
 * 待应用 DO migration → `do-migration`（受 allow_do_lifecycle 约束）；其它错误 → null（原样抛）。
 * @param {string} text
 * @returns {"create" | "do-migration" | null}
 */
export function uploadFallbackFor(text) {
  if (isWorkerMissing(text)) return "create";
  if (isPendingDoMigration(text)) return "do-migration";
  return null;
}

/**
 * 上传新版本（不切流量）。有待应用的 DO migration（versions upload 拒）改走 `wrangler deploy` 原子上线（ADR-0318 §4.3）：
 * 未放行（mainnet 缺 allow_do_lifecycle）直接抛。返回 `{ versionId, atomic }`；atomic = 已 100% 上线、不可渐进。
 */
function uploadWorker(ctx, { allowDoLifecycle }) {
  let uploaded;
  try {
    uploaded = wrangler(ctx.wranglerVersion, ["versions", "upload", ...ctx.common], ctx.cwd);
  } catch (error) {
    const fallback = uploadFallbackFor(error.output ?? "");
    if (fallback === null) throw error;
    if (fallback === "do-migration" && !allowDoLifecycle)
      throw new Error(
        "有待应用的 Durable Object migration，只能 wrangler deploy 原子上线（不可渐进、不可跨此点回滚）：须 dispatch 输入 allow_do_lifecycle=true 放行（ADR-0318 §4.3）",
      );
    console.log(
      fallback === "create"
        ? "↪ Worker 尚不存在：首次发布改走 wrangler deploy（原子上线）"
        : "↪ 有待应用的 Durable Object migration：改走 wrangler deploy（不可渐进，ADR-0318 §4.3）",
    );
    const deployed = wrangler(ctx.wranglerVersion, ["deploy", ...ctx.common], ctx.cwd);
    const versionId = parseDeployVersionId(deployed);
    if (!versionId) throw new Error("wrangler deploy 输出里找不到 Current Version ID");
    return { versionId, atomic: true };
  }
  const versionId = parseUploadVersionId(uploaded);
  if (!versionId) throw new Error("versions upload 输出里找不到 Worker Version ID");
  return { versionId, atomic: false };
}

/**
 * 渐进拆分的旧版本：active 是单一 100% 版本就用它；上次发布停在某档（数据不足，active 是拆分）时，取上一条成功 Deployment
 * 记录的版本——须正是拆分里的一支，否则线上状态不明，拒绝再拆。
 * @param {string | null} active
 * @param {Array<{ versionId: string, percentage: number }>} split
 * @param {string | null | undefined} previousVersion
 */
export function canaryBaseline(active, split, previousVersion) {
  if (active) return active;
  if (previousVersion && split.some((v) => v.versionId === previousVersion)) return previousVersion;
  return null;
}

/** 切流量：`versions deploy <新>@<p>% [<旧>@<100-p>%]`。 */
function deploySplit(ctx, newVersion, oldVersion, percent) {
  retryOnVersionLag(() =>
    wrangler(
      ctx.wranglerVersion,
      [
        "versions",
        "deploy",
        ...splitArgs(newVersion, oldVersion, percent),
        "--yes",
        "--message",
        ctx.message,
        ...envArgs(ctx.network),
      ],
      ctx.cwd,
    ),
  );
}

/** 路由 / 自定义域名 / cron 不随版本走（versions upload 输出明说须 `wrangler triggers deploy`）：每次 100% 后对齐一次，幂等。 */
function syncTriggers(ctx) {
  wrangler(
    ctx.wranglerVersion,
    ["triggers", "deploy", "--config", "wrangler.jsonc", ...envArgs(ctx.network)],
    ctx.cwd,
  );
}

/** 非渐进：上传 + 切 100% + triggers。返回新版本 id 与方式。 */
function shipWorker(ctx, options) {
  const { versionId, atomic } = uploadWorker(ctx, options);
  if (atomic) return { versionId, mode: "deploy（DO migration）" };
  deploySplit(ctx, versionId, null, 100);
  syncTriggers(ctx);
  return { versionId, mode: "versions upload + deploy" };
}

/** 探针 + CF active 双确认（100% 时）。 */
async function confirmFull(target, versionId, release, timeoutMs) {
  const probe = await waitForProbe(
    target.probe,
    { versionId, release, frontend: target.frontend },
    { timeoutMs },
  );
  if (!probe.ok)
    throw new Error(
      `探针 ${target.probe} 超时（${timeoutMs / 1000}s）未回新版本，最后：${probe.last}`,
    );
  const confirmed = await waitForActive(versionId, {
    getActive: () => activeVersion(target.worker),
  });
  if (!confirmed.ok)
    throw new Error(`CF active deployment = ${confirmed.active}，不是刚上传的 ${versionId}`);
  return probe.at;
}

/** 渐进档的确认：CF 最新一条 deployment 里新版本恰为 percent%（拆分档探针打到哪版是随机的，只靠 CF API）。 */
async function confirmSplit(worker, versionId, percent) {
  const confirmed = await waitForActive(`${versionId}@${percent}`, {
    getActive: async () => {
      const split = await activeSplit(worker);
      const share = split.find((v) => v.versionId === versionId)?.percentage;
      return `${versionId}@${share ?? 0}`;
    },
  });
  if (!confirmed.ok)
    throw new Error(`CF 最新 deployment 里新版本不是 ${percent}%：${confirmed.active}`);
}

async function cli(argv) {
  if (argv[0] === "--self-test") return selfTest();
  const network = requireNetwork(argOf(argv, "--network"));
  const dir = argOf(argv, "--dir");
  const trustedSrc = argOf(argv, "--trusted-src");
  const sha = argOf(argv, "--sha");
  const release = argOf(argv, "--release");
  const drill = argOf(argv, "--drill-confirm-fail") || process.env.RELEASE_DRILL_CONFIRM_FAIL || "";
  if (!dir || !trustedSrc || !/^[0-9a-f]{40}$/.test(sha ?? "") || !/^\d+$/.test(release ?? "")) {
    throw new UsageError(
      "用法：deploy --network <testnet|mainnet> --dir <artifact> --trusted-src <dir> --sha <40 位> --release <run id>",
    );
  }
  const artifact = path.resolve(dir);
  const manifest = JSON.parse(fs.readFileSync(path.join(artifact, "manifest.json"), "utf8"));
  const { targets, errors, spec } = loadTargets(network);
  const { order, errors: orderErrors } = releaseOrder(targets, spec.cycleAllowlist);
  const gateErrors = [
    ...errors,
    ...orderErrors,
    ...checkManifest(manifest, { network, sha, release, order }),
    ...checkTrustedFiles(artifact, path.resolve(trustedSrc), order, network),
  ];
  if (gateErrors.length > 0) throw new Error(`发布前置闸：\n  - ${gateErrors.join("\n  - ")}`);
  if (drill && !order.includes(drill))
    throw new UsageError(`演练目标 ${drill} 不在发布目标里：${order.join(", ")}`);

  // 渐进部署：mainnet 恒开；testnet 只在演练时开（默认 100%，ADR-0318 §5）。演练开关一律只许 testnet。
  const canary = network === "mainnet" || argv.includes("--canary");
  const canarySpec = canary ? readCanarySpec(spec) : null;
  const observeArg = argOf(argv, "--observe-minutes");
  const drillBreach =
    argOf(argv, "--drill-canary-breach") || process.env.RELEASE_DRILL_CANARY_BREACH || "";
  if (network === "mainnet" && (drill || drillBreach || observeArg))
    throw new UsageError("演练开关（drill_* / observe_minutes）只许 testnet");
  if (!canary && (drillBreach || observeArg))
    throw new UsageError("drill_canary_breach / observe_minutes 须配 --canary");
  const canaryDrill = canary ? parseDrill(drillBreach, canarySpec.steps) : null;
  const observeMinutes = observeArg ? Number(observeArg) : canarySpec?.observeMinutes;
  if (canary && !(Number.isInteger(observeMinutes) && observeMinutes >= 1))
    throw new UsageError(`--observe-minutes 须为正整数，实际：${observeArg}`);
  // testnet 无 DO 生命周期闸（向来直接 wrangler deploy）；mainnet 须显式放行。
  const allowDoLifecycle = network === "testnet" || argv.includes("--allow-do-lifecycle");
  const sentryToken = process.env.SENTRY_RELEASE_READ_TOKEN;
  if (canary && network === "mainnet" && !sentryToken)
    throw new Error(
      "mainnet 渐进部署缺 SENTRY_RELEASE_READ_TOKEN：判据取不到数，拒发（ADR-0318 §6）",
    );
  const sentry =
    canary && sentryToken
      ? sentryClient({ token: sentryToken, org: process.env.SENTRY_ORG || "sigla" })
      : null;
  const acceptInsufficient = argv.includes("--accept-insufficient");
  if (acceptInsufficient && !canary) throw new UsageError("--accept-insufficient 须配渐进部署");
  // 演练缩短观察窗时不延长（testnet 流量小，演练要的是回退链路）；否则样本不足延长到 maxObserveMinutes。
  const maxObserveMinutes = observeArg ? observeMinutes : canarySpec?.maxObserveMinutes;
  // 发布开始时已在报的 SLO 告警：观察窗只认之后新触发的（ADR-0364，SIG-46 review Y2）。取不到 = 拒发（fail-closed）。
  const sloBaseline = sentry
    ? await fetchFiringSlo(sentry, { network, titlePrefix: canarySpec.sloAlerts.titlePrefix })
    : [];

  const started = Date.now();
  const timeoutMs = (spec.confirmTimeoutSeconds ?? 300) * 1000;
  const environmentUrl = new URL(spec.probes.web?.[network] ?? "https://sigla.pro").origin;
  const previousRecord = await latestSuccess(network);
  const previousRelease = previousRecord?.payload?.release;
  const stale = staleReleaseError(release, previousRelease);
  if (stale) throw new Error(`发布前置闸：\n  - ${stale}`);
  const webFloorLine = releaseVarArgs(release, previousRelease).some((a) =>
    a.startsWith("SIGLA_PREV_RELEASE:"),
  )
    ? `- web 最低版本线：release ${previousRelease}（上一次成功发布）`
    : "- ⚠️ web 最低版本线：无上一次成功发布序号，本次 web 不设线（闸对 web 放行）";
  const header = [
    `## 发布 ${network} · release ${release} · \`${sha.slice(0, 12)}\``,
    "",
    `- 顺序：${order.join(" → ")}`,
    `- 回退基准：${previousRecord ? `Deployment ${previousRecord.id}（release ${previousRecord.payload?.release}，\`${String(previousRecord.sha).slice(0, 12)}\`）` : "无成功 Deployment，用发布前的 active 版本"}`,
    webFloorLine,
    ...(drill ? [`- ⚠️ 演练：${drill} 上线后强制判确认失败`] : []),
    ...(canary
      ? [
          `- 渐进：${canarySpec.steps.join(" → ")}%，观察窗 ${observeMinutes} 分钟（样本不足延长到 ${maxObserveMinutes} 分钟）${network === "testnet" ? "（testnet 演练）" : ""}；web 最后 100%`,
          ...(acceptInsufficient
            ? [
                `- ⚠️ accept_insufficient（${process.env.GITHUB_ACTOR ?? "本地"}）：观察窗到上限仍样本不足时人工放行`,
              ]
            : []),
          ...(sloBaseline.length > 0
            ? [
                `- 发布前已在报的 SLO 告警（记录，不挡发布）：${sloBaseline.map((i) => i.title).join("；")}`,
              ]
            : []),
        ]
      : []),
    ...(canaryDrill
      ? [`- ⚠️ 演练：${canaryDrill.percent}% 观察窗注入 ${canaryDrill.criterion} 越线`]
      : []),
    ...(allowDoLifecycle && network === "mainnet"
      ? ["- ⚠️ allow_do_lifecycle：DO 生命周期变更的 Worker 原子上线"]
      : []),
    "",
  ];

  const canaryLog = [];
  const steps = [];
  let failure = null;
  let commands = [];
  let d1 = {};
  try {
    commands = migrationCommands(
      network,
      targets.filter((t) => order.includes(t.app)),
      manifest.apps,
    );
    d1 = migrationLevels(commands, artifact);
    assertMigrationHistory(commands, artifact);
    applyMigrations(commands, artifact);
    header.push(
      `- D1 expand：${commands.length} 个库已 apply（${commands.map((c) => c.label).join("、") || "无"}）`,
      "",
    );
  } catch (error) {
    failure = { app: "D1 expand", reason: error.message.replace(/\s*\n\s*/g, " ") };
  }

  /** 每个 Worker 的发布步：回退基准 = 上一条成功 Deployment 记录的版本，没有则取发布前的 active。 */
  const stepFor = async (app) => {
    const existing = steps.find((s) => s.app === app);
    if (existing) return existing;
    const target = targets.find((t) => t.app === app);
    const active = await activeVersion(target.worker);
    const previousVersion = previousRecord?.payload?.workers?.[app]?.versionId ?? null;
    const step = {
      app,
      worker: target.worker,
      target,
      baseline:
        canary && !active
          ? canaryBaseline(active, await activeSplit(target.worker), previousVersion)
          : active,
      previous: previousVersion ?? active,
      current: null,
      atomic: false,
      mode: "",
      confirmedAt: null,
      seconds: 0,
      ctx: shipContext({
        network,
        release,
        previousRelease,
        sha,
        cwd: path.join(artifact, app),
        wranglerVersion: manifest.apps[app].wrangler,
        entry: manifest.apps[app].entry,
      }),
    };
    steps.push(step);
    return step;
  };
  /** 跑一步并计时；抛错 = 本次发布失败于该步。 */
  const timed = async (label, app, fn) => {
    const t0 = Date.now();
    console.log(`::group::${label}`);
    try {
      await fn();
    } catch (error) {
      failure = { app, reason: error.message.split("\n")[0] };
    } finally {
      const step = steps.find((s) => s.app === app);
      if (step) step.seconds += Math.round((Date.now() - t0) / 1000);
      console.log("::endgroup::");
    }
    return !failure;
  };
  const drillConfirm = (app) => {
    if (drill === app) throw new Error("演练注入：强制判确认失败（RELEASE_DRILL_CONFIRM_FAIL）");
  };

  if (!failure && !canary) {
    for (const app of order) {
      const ok = await timed(`${app}`, app, async () => {
        const step = await stepFor(app);
        const shipped = shipWorker(step.ctx, { allowDoLifecycle });
        step.current = shipped.versionId;
        step.mode = shipped.mode;
        step.confirmedAt = await confirmFull(step.target, shipped.versionId, release, timeoutMs);
        drillConfirm(app);
      });
      if (!ok) break;
    }
  }

  if (!failure && canary) {
    const frontend = new Set(targets.filter((t) => t.frontend).map((t) => t.app));
    const oldRelease = String(previousRecord?.payload?.release ?? "local");
    phases: for (const phase of canaryPhases(order, frontend, canarySpec.steps)) {
      for (const app of phase.apps) {
        const ok = await timed(`${app} → ${phase.percent}%`, app, async () => {
          const step = await stepFor(app);
          if (step.atomic) return; // DO 生命周期变更：第一档已 100%
          if (!step.current) {
            const uploaded = uploadWorker(step.ctx, { allowDoLifecycle });
            step.current = uploaded.versionId;
            step.atomic = uploaded.atomic;
            if (uploaded.atomic) {
              step.mode = "deploy（DO migration，不可渐进）";
              step.confirmedAt = await confirmFull(step.target, step.current, release, timeoutMs);
              drillConfirm(app);
              return;
            }
          }
          if (phase.percent < 100 && !step.baseline)
            throw new Error("发布前 active 不是单一 100% 版本（上一次渐进没走完？），不能再拆分");
          deploySplit(step.ctx, step.current, step.baseline, phase.percent);
          step.mode = step.target.frontend
            ? "versions upload + deploy（最后直接 100%）"
            : `渐进 ${canarySpec.steps.filter((p) => p <= phase.percent).join(" → ")}%`;
          if (phase.percent < 100) {
            await confirmSplit(step.worker, step.current, phase.percent);
            return;
          }
          syncTriggers(step.ctx);
          step.confirmedAt = await confirmFull(step.target, step.current, release, timeoutMs);
          drillConfirm(app);
        });
        if (!ok) break phases;
      }
      if (!phase.observe) continue;
      const watched = phase.apps.filter((app) => !steps.find((s) => s.app === app)?.atomic);
      console.log(
        `::group::观察窗 ${phase.percent}%（${observeMinutes} 分钟）：${watched.join("、")}`,
      );
      const verdict = await observeWindow({
        minutes: observeMinutes,
        maxMinutes: maxObserveMinutes,
        acceptInsufficient,
        pollSeconds: canarySpec.pollSeconds,
        collect: (since, until) =>
          sentry
            ? collectWindow(sentry, {
                apps: watched,
                spec: canarySpec,
                network,
                newRelease: release,
                oldRelease,
                since,
                until,
              })
            : Promise.resolve({ apps: {}, slo: { firing: [] } }),
        judge: (data) => {
          const judged = judgeWindow(data, canarySpec, {
            drill: canaryDrill?.percent === phase.percent ? canaryDrill.criterion : "",
            sloBaseline,
          });
          if (!sentry)
            judged.rows.unshift({
              app: "*",
              criterion: "全部",
              status: "skipped",
              detail: "无 SENTRY_RELEASE_READ_TOKEN，判据不作数（只 testnet 演练允许）",
            });
          return judged;
        },
      });
      console.log("::endgroup::");
      canaryLog.push(
        `### 观察窗 ${phase.percent}%（${verdict.startedAt} 起 ${verdict.minutes} 分钟，判 ${verdict.evaluations} 次，新 release ${release} vs 旧 ${oldRelease}）${verdict.ok ? "：✅ 放行" : verdict.held ? "：⏸ 数据不足，停档" : "：❌ 越线"}`,
        "",
        ...(verdict.ok && verdict.reason ? [`> ⚠️ ${verdict.reason}`, ""] : []),
        ...criteriaRows(verdict.rows),
        "",
      );
      if (!verdict.ok) {
        failure = { app: `观察窗 ${phase.percent}%`, reason: verdict.reason, held: verdict.held };
        break;
      }
    }
  }

  const rows = [
    "| # | Worker | 方式 | version id | 确认时刻（UTC） | 用时 |",
    "|---|---|---|---|---|---|",
    ...steps.map(
      (s, i) =>
        `| ${i + 1} | ${s.app}（${s.worker}） | ${s.mode || "—"} | \`${s.current ?? "-"}\` | ${s.confirmedAt ?? "❌"} | ${s.seconds}s |`,
    ),
  ];
  const workers = Object.fromEntries(
    steps.map((s) => [s.app, { worker: s.worker, versionId: s.current }]),
  );

  let contractLine = "- D1 contract：✅ 无待应用的 contract 迁移或已全部 apply";
  let contractError = null;
  if (!failure) {
    try {
      applyMigrations(commands, artifact, "contract");
      contractLine = `- D1 contract：✅ 已 apply（${commands.map((c) => c.label).join("、") || "无"}）`;
    } catch (error) {
      contractError = error.message.split("\n")[0];
      contractLine = `- D1 contract：❌ ${contractError}（Worker 已全部上线并确认，不回退：新代码兼容两相）`;
    }
  }

  if (!failure) {
    const id = await recordDeployment({
      environment: network,
      sha,
      state: "success",
      description: `release ${release}：${order.join(" → ")} 全部确认`,
      environmentUrl,
      payload: { release, sha, network, workers, d1 },
    });
    summary([
      ...header,
      ...rows,
      "",
      ...canaryLog,
      contractLine,
      "- 冒烟：⏭ 未接（SIG-44 已部署冒烟 `e2e:deployed-smoke` 未进发布 runner，ADR-0318 §4.6 待接）",
      `- GitHub Deployment：${id}（success）`,
      `- 总用时：${Math.round((Date.now() - started) / 1000)}s`,
    ]);
    if (contractError) {
      await feishu(
        `【Sigla 发布】${network} release ${release}：Worker 已全部上线，但 D1 contract 迁移失败：${contractError}\n${runUrl()}`,
      ).catch(() => {});
      throw new Error(`D1 contract 迁移失败：${contractError}`);
    }
    console.log(`✓ ${network} release ${release} 全部上线并确认`);
    return;
  }

  if (failure.held) {
    // 数据不足：停在当前档，不回退（判据没越线，回退同样是没有依据的决定），交人处理。
    const id = await recordDeployment({
      environment: network,
      sha,
      state: "error",
      description: `release ${release} 停在 ${failure.app}：数据不足，待人工回退或放行`,
      environmentUrl,
      payload: { release, sha, network, workers, heldAt: failure.app, reason: failure.reason },
    }).catch((error) => `记录失败：${error.message}`);
    const next =
      "处置：回退 = dispatch action=rollback（留空 rollback_to = 回到上一条成功 Deployment）；继续 = 同一 sha 重新 dispatch 并勾 accept_insufficient。";
    summary([
      ...header,
      ...rows,
      "",
      ...canaryLog,
      `### ⏸ 停在 ${failure.app}：${failure.reason}`,
      "",
      `- ${next}`,
      `- GitHub Deployment：${id}（error）`,
    ]);
    await feishu(
      [
        `【Sigla 发布暂停】${network} release ${release}（${sha.slice(0, 12)}）停在 ${failure.app}`,
        failure.reason,
        next,
        runUrl(),
      ].join("\n"),
    );
    throw new Error(`发布停在 ${failure.app}（数据不足），待人工回退或放行`);
  }

  console.error(`✗ ${failure.app}：${failure.reason}`);
  const results = await executeRollback(
    rollbackPlan(steps.filter((s) => s.current)),
    `auto rollback: release ${release} failed at ${failure.app}`,
  );
  const id = await recordDeployment({
    environment: network,
    sha,
    state: "failure",
    description: `release ${release} 在 ${failure.app} 失败，已按反序回退`,
    environmentUrl,
    payload: { release, sha, network, workers, failedAt: failure.app, reason: failure.reason },
  }).catch((error) => `记录失败：${error.message}`);
  summary([
    ...header,
    ...rows,
    "",
    ...canaryLog,
    `### ❌ 失败于 ${failure.app}：${failure.reason}`,
    "",
    "按发布顺序反序回退：",
    "",
    ...rollbackRows(results),
    "",
    `- GitHub Deployment：${id}（failure）`,
  ]);
  await feishu(
    [
      `【Sigla 发布失败】${network} release ${release}（${sha.slice(0, 12)}）`,
      `失败于 ${failure.app}：${failure.reason}`,
      `回退：${results.map((r) => `${r.app}${r.action === "skip" ? "（跳过）" : r.ok ? "✓" : "✗"}`).join(" ")}`,
      runUrl(),
    ].join("\n"),
  );
  throw new Error(
    `发布失败于 ${failure.app}，已回退（${results.every((r) => r.ok) ? "全部成功" : "有失败，见 summary"}）`,
  );
}

function selfTest() {
  const t = selfTester("release/deploy");
  t.expect(
    "抹掉邮箱",
    redact("Author: someone.x+y@example.co.jp  at 12:00") === "Author: <email>  at 12:00",
  );
  t.expect(
    "不误伤 version 号与 @100%",
    redact("abc@100% wrangler@4.148.0") === "abc@100% wrangler@4.148.0",
  );
  const sha = "a".repeat(40);
  const good = {
    network: "testnet",
    sha,
    release: "42",
    order: ["server", "web"],
    apps: {
      server: { wrangler: "4.148.0", entry: "bundle/index.js" },
      web: { wrangler: "4.148.0", entry: "bundle/worker.js" },
    },
  };
  const want = { network: "testnet", sha, release: 42, order: ["server", "web"] };
  t.expect("manifest 一致无错", checkManifest(good, want).length === 0);
  t.expect("网络不符红", checkManifest({ ...good, network: "mainnet" }, want).length === 1);
  t.expect("sha 不符红", checkManifest({ ...good, sha: "b".repeat(40) }, want).length === 1);
  t.expect(
    "顺序与受信解析不符红",
    checkManifest({ ...good, order: ["web", "server"] }, want).some((e) => e.includes("发布顺序")),
  );
  t.expect(
    "wrangler 版本非 semver 红（npx 注入）",
    checkManifest(
      {
        ...good,
        apps: { ...good.apps, server: { wrangler: "4.148.0 && curl x", entry: "bundle/index.js" } },
      },
      want,
    ).length === 1,
  );
  t.expect(
    "入口越出 bundle/ 红",
    checkManifest(
      { ...good, apps: { ...good.apps, web: { wrangler: "4.148.0", entry: "../../etc/x.js" } } },
      want,
    ).length === 1,
  );
  t.expect(
    "缺目标红",
    checkManifest({ ...good, apps: { server: good.apps.server } }, want).some((e) =>
      e.includes("缺 web"),
    ),
  );
  t.expect(
    "有上一次成功发布：注入 SIGLA_PREV_RELEASE",
    releaseVarArgs("42", "41").join(" ") === "--var SIGLA_RELEASE:42 --var SIGLA_PREV_RELEASE:41",
  );
  t.expect(
    "首次发布 / 序号非法 / 同号重跑：不注入 SIGLA_PREV_RELEASE",
    [undefined, "x", "42"].every((prev) => releaseVarArgs("42", prev).length === 2),
  );
  t.expect(
    "prev > release（旧 release 后到）：不注入 SIGLA_PREV_RELEASE",
    releaseVarArgs("19000000099", "19000000100").length === 2 &&
      releaseVarArgs("999", "1000").length === 2,
  );
  t.expect("序号按位数比（不经 Number）", compareRelease("999", "1000") < 0);
  t.expect(
    "旧 release 后到：前置闸拒发",
    staleReleaseError("19000000099", "19000000100")?.includes("拒发") === true,
  );
  t.expect(
    "新 release / 同号重跑 / 无上一次：前置闸放行",
    [
      ["19000000100", "19000000099"],
      ["42", "42"],
      ["42", undefined],
    ].every(([r, p]) => staleReleaseError(r, p) === null),
  );
  // 产物 vs 受信 checkout
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-trusted-"));
  try {
    const write = (file, text) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const config = JSON.stringify({
      name: "w",
      d1_databases: [{ binding: "A", migrations_dir: "m" }],
    });
    const art = path.join(scratch, "artifact");
    const trusted = path.join(scratch, "trusted");
    write(path.join(art, "server/wrangler.jsonc"), config);
    write(path.join(art, "server/m/0001_a.sql"), "-- phase: expand\n");
    write(path.join(trusted, "apps/server/wrangler.jsonc"), config);
    write(path.join(trusted, "apps/server/m/0001_a.sql"), "-- phase: expand\n");
    t.expect(
      "产物与受信 checkout 一致无错",
      checkTrustedFiles(art, trusted, ["server"], "testnet").length === 0,
    );
    write(path.join(art, "server/m/0002_evil.sql"), "-- phase: expand\nDROP TABLE x;\n");
    t.expect(
      "产物多出迁移红",
      checkTrustedFiles(art, trusted, ["server"], "testnet").some((e) => e.includes("文件集")),
    );
    fs.rmSync(path.join(art, "server/m/0002_evil.sql"));
    write(path.join(art, "server/m/0001_a.sql"), "-- phase: expand\nDROP TABLE x;\n");
    t.expect(
      "产物迁移被改红",
      checkTrustedFiles(art, trusted, ["server"], "testnet").some((e) => e.includes("0001_a.sql")),
    );
    write(path.join(art, "server/wrangler.jsonc"), config.replace('"w"', '"evil"'));
    t.expect(
      "产物 wrangler.jsonc 被改红",
      checkTrustedFiles(art, trusted, ["server"], "testnet").some((e) =>
        e.includes("wrangler.jsonc"),
      ),
    );
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  t.expect("渐进旧版本：active 单一 100% 直接用", canaryBaseline("o", [], "p") === "o");
  t.expect(
    "首次发布的新 Worker 走 deploy 创建",
    uploadFallbackFor(
      "You cannot upload a new version of a Worker that does not yet exist. Please run the `deploy` command first.",
    ) === "create",
  );
  t.expect(
    "待应用 DO migration 走受放行约束的 deploy",
    uploadFallbackFor(
      "This Worker has a pending Durable Object migration, which cannot be applied by `wrangler versions upload`.",
    ) === "do-migration",
  );
  t.expect("普通错误不触发兜底", uploadFallbackFor("Authentication error [code: 10000]") === null);
  t.expect(
    "渐进旧版本：上次停档（拆分）取上一条成功的版本",
    canaryBaseline(
      null,
      [
        { versionId: "held", percentage: 10 },
        { versionId: "p", percentage: 90 },
      ],
      "p",
    ) === "p",
  );
  t.expect(
    "渐进旧版本：拆分里没有上一条成功的版本 = 线上不明，拒",
    canaryBaseline(null, [{ versionId: "x", percentage: 50 }], "p") === null,
  );
  const lag = Object.assign(new Error("x"), { output: "failed [code: 100146]" });
  let calls = 0;
  const slept = [];
  t.expect(
    "100146 重试到成功",
    retryOnVersionLag(
      () => {
        if (++calls < 3) throw lag;
        return "ok";
      },
      { sleep: (ms) => slept.push(ms), delayMs: 7 },
    ) === "ok" &&
      calls === 3 &&
      slept.length === 2,
  );
  calls = 0;
  let threw = false;
  try {
    retryOnVersionLag(
      () => {
        calls++;
        throw Object.assign(new Error("x"), { output: "Authentication error [code: 10000]" });
      },
      { sleep: noSleep },
    );
  } catch {
    threw = true;
  }
  t.expect("其它错误不重试", threw && calls === 1);
  calls = 0;
  try {
    retryOnVersionLag(
      () => {
        calls++;
        throw lag;
      },
      { attempts: 3, sleep: noSleep },
    );
  } catch {
    // 预期：次数耗尽后抛
  }
  t.expect("持续 100146 耗尽次数后抛", calls === 3);
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(cli);
