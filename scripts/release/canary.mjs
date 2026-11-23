#!/usr/bin/env node
// canary.mjs — mainnet 渐进部署的分档与回退判据（ADR-0318 §5 / §6，SIG-85）。判定全是纯函数，I/O 由调用方注入。
//
//   node scripts/release/canary.mjs --self-test
//   node scripts/release/canary.mjs --evaluate --network <testnet|mainnet> --new <release> --old <release> [--since <分钟>]
//       本地 / 演练用：拿真实 Sentry 数据按判据算一遍（凭据 SENTRY_RELEASE_READ_TOKEN，缺省读 ~/.sigla/sentry/auth-token），
//       打印判据表，不部署、不回退。
//
// 分档（canaryPhases）：可渐进的 Worker 按发布依赖序先全部上 10%，观察窗；再按序 50%，观察窗；再按序 100%（此时才同步 triggers、
// 用探针确认）；前端壳（web）最后直接 100%。DO 生命周期变更的 Worker 只能 `wrangler deploy` 原子上线，在第一档就 100%、之后各档跳过。
//
// 判据（阈值在 release.targets.json 的 `canary` 段，改阈值走 PR）：新旧版本在**同一个观察窗**里并行接流量，按 Sentry `release` 拆开对比：
//   - spanFailure：该 Worker 的交易关键路径 span 失败率，新 > max(旧 × ratio, 旧 + absolutePp 个百分点) 越线；
//   - unhandledErrors：未处理错误事件按请求数折算成错误率（= 按流量份额折算），新 > 旧 × ratio 越线（且新版错误数 ≥ minErrors）；
//   - sloAlerts：该网 ADR-0317 SLO 告警（Sentry metric issue，名字以 `[slo] ` 开头）**发布开始后新触发**的即越线；
//     发布前已在报的记入 summary 但不挡（否则存量告警挡住一切发布，包括修它的 hotfix，ADR-0364，SIG-46 review Y2）。
// 样本不足 ≠ 放行（ADR-0364，SIG-46 review Y1）：新版或旧版样本不足（span < minSpans、请求 < minRequests）时观察窗走满 observeMinutes
// 后继续延长、每 pollSeconds 再判，直到够样本或到 maxObserveMinutes；到上限仍不足 → 判「数据不足」，发布停在当前档（不回退）
// 并告警，由人 dispatch 回退（action=rollback）或带 accept_insufficient 重发（到上限仍不足时人工放行，summary 留痕）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { argOf, main, readJsonc, requireNetwork, ROOT, selfTester, UsageError } from "./lib.mjs";

export const CRITERIA = ["spanFailure", "unhandledErrors", "sloAlerts"];

/**
 * 读并校验 release.targets.json 的 `canary` 段。缺字段 / 类型不对直接抛：阈值错了宁可不发。
 * @returns {{ steps: number[], observeMinutes: number, maxObserveMinutes: number, pollSeconds: number,
 *   spanFailure: { ratio: number, absolutePp: number, minSpans: number, spans: Record<string, string[]> },
 *   unhandledErrors: { ratio: number, minRequests: number, minErrors: number },
 *   sloAlerts: { titlePrefix: string },
 *   projects: Record<string, string> }}
 */
export function readCanarySpec(spec) {
  const c = spec?.canary;
  const errors = [];
  const num = (value, label, { min = 0, int = false } = {}) => {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < min ||
      (int && !Number.isInteger(value))
    )
      errors.push(
        `canary.${label} 须为 ≥ ${min} 的${int ? "整数" : "数"}，实际：${JSON.stringify(value)}`,
      );
  };
  if (!c || typeof c !== "object")
    throw new Error("release.targets.json 缺 canary 段（ADR-0318 §6 阈值）");
  const steps = c.steps;
  if (
    !Array.isArray(steps) ||
    steps.length < 1 ||
    steps.at(-1) !== 100 ||
    steps.some((p, i) => !Number.isInteger(p) || p <= 0 || p > 100 || (i > 0 && p <= steps[i - 1]))
  )
    errors.push(`canary.steps 须为严格递增、以 100 结尾的百分比，实际：${JSON.stringify(steps)}`);
  num(c.observeMinutes, "observeMinutes", { min: 1, int: true });
  num(c.maxObserveMinutes, "maxObserveMinutes", {
    min: typeof c.observeMinutes === "number" ? c.observeMinutes : 1,
    int: true,
  });
  num(c.pollSeconds, "pollSeconds", { min: 10, int: true });
  num(c.spanFailure?.ratio, "spanFailure.ratio", { min: 1 });
  num(c.spanFailure?.absolutePp, "spanFailure.absolutePp");
  num(c.spanFailure?.minSpans, "spanFailure.minSpans", { min: 1, int: true });
  num(c.unhandledErrors?.ratio, "unhandledErrors.ratio", { min: 1 });
  num(c.unhandledErrors?.minRequests, "unhandledErrors.minRequests", { min: 1, int: true });
  num(c.unhandledErrors?.minErrors, "unhandledErrors.minErrors", { min: 1, int: true });
  if (typeof c.sloAlerts?.titlePrefix !== "string" || !c.sloAlerts.titlePrefix)
    errors.push("canary.sloAlerts.titlePrefix 须为非空字符串");
  for (const [app, spans] of Object.entries(c.spanFailure?.spans ?? {})) {
    if (!Array.isArray(spans) || spans.some((s) => !/^[\w.]+$/.test(s)))
      errors.push(`canary.spanFailure.spans.${app} 须为 span 名数组`);
  }
  for (const [app, project] of Object.entries(c.projects ?? {})) {
    if (!/^[\w-]+$/.test(String(project))) errors.push(`canary.projects.${app} 不是合法项目 slug`);
  }
  if (errors.length > 0) throw new Error(`canary 阈值段不合法：\n  - ${errors.join("\n  - ")}`);
  return {
    steps,
    observeMinutes: c.observeMinutes,
    maxObserveMinutes: c.maxObserveMinutes,
    pollSeconds: c.pollSeconds,
    spanFailure: c.spanFailure,
    unhandledErrors: c.unhandledErrors,
    sloAlerts: c.sloAlerts,
    projects: c.projects ?? {},
  };
}

/**
 * 分档计划。`order` 为发布依赖序；`frontend` 为前端壳（最后直接 100%）。
 * @returns {Array<{ percent: number, apps: string[], observe: boolean }>}
 */
export function canaryPhases(order, frontend, steps) {
  const workers = order.filter((app) => !frontend.has(app));
  const phases = steps.map((percent) => ({ percent, apps: [...workers], observe: percent < 100 }));
  const tail = order.filter((app) => frontend.has(app));
  if (tail.length > 0) phases.push({ percent: 100, apps: tail, observe: false });
  return phases;
}

/** 新旧拆分：`versions deploy <new>@<p>% <old>@<100-p>%` 的参数。100% 只带新版。 */
export function splitArgs(newVersion, oldVersion, percent) {
  if (percent === 100) return [`${newVersion}@100%`];
  if (!oldVersion) throw new Error("渐进部署须有旧版本（当前 active 不是单一 100% 版本）");
  return [`${newVersion}@${percent}%`, `${oldVersion}@${100 - percent}%`];
}

const pct = (rate) => `${(rate * 100).toFixed(2)}%`;

/**
 * 关键路径 span 失败率：新 > max(旧 × ratio, 旧 + absolutePp pp)。
 * @param {{ newer: { count: number, failureRate: number }, older: { count: number, failureRate: number } }} stats
 */
export function judgeSpanFailure({ newer, older }, cfg) {
  if (newer.count < cfg.minSpans || older.count < cfg.minSpans)
    return {
      status: "insufficient",
      detail: `样本不足（新 ${newer.count} / 旧 ${older.count} 个 span，须各 ≥ ${cfg.minSpans}）`,
    };
  const limit = Math.max(older.failureRate * cfg.ratio, older.failureRate + cfg.absolutePp / 100);
  const breach = newer.failureRate > limit;
  return {
    status: breach ? "breach" : "ok",
    detail: `新 ${pct(newer.failureRate)}（${newer.count}）vs 旧 ${pct(older.failureRate)}（${older.count}），线 ${pct(limit)}`,
  };
}

/**
 * 未处理错误按流量份额折算：错误率 = 错误事件 / 请求，新 > 旧 × ratio 越线，且新版错误数 ≥ minErrors（单个事件不判）。
 * @param {{ newer: { errors: number, requests: number }, older: { errors: number, requests: number } }} stats
 */
export function judgeUnhandledErrors({ newer, older }, cfg) {
  if (newer.requests < cfg.minRequests || older.requests < cfg.minRequests)
    return {
      status: "insufficient",
      detail: `样本不足（新 ${newer.requests} / 旧 ${older.requests} 个请求，须各 ≥ ${cfg.minRequests}）`,
    };
  const rateNew = newer.errors / newer.requests;
  const rateOld = older.errors / older.requests;
  const breach = rateNew > rateOld * cfg.ratio && newer.errors >= cfg.minErrors;
  return {
    status: breach ? "breach" : "ok",
    detail: `新 ${newer.errors}/${newer.requests}（${pct(rateNew)}）vs 旧 ${older.errors}/${older.requests}（${pct(rateOld)}），线 旧 × ${cfg.ratio} 且 ≥ ${cfg.minErrors} 个`,
  };
}

/**
 * 该网 SLO 告警：发布开始后新触发的未解决 `[slo] ` metric issue 即越线（无样本概念）。`preexisting` = 发布开始时已在报的
 * （按 issue id 比），只记不挡。
 * @param {{ firing: Array<{ id: string, title: string }> }} slo
 * @param {Array<{ id: string, title: string }>} preexisting
 */
export function judgeSloAlerts({ firing }, preexisting = []) {
  const before = new Set(preexisting.map((i) => String(i.id)));
  const fresh = firing.filter((i) => !before.has(String(i.id)));
  const carried = firing.filter((i) => before.has(String(i.id)));
  const note =
    carried.length > 0 ? `；发布前已在报（不挡）：${carried.map((i) => i.title).join("；")}` : "";
  return fresh.length > 0
    ? { status: "breach", detail: `发布后新触发：${fresh.map((i) => i.title).join("；")}${note}` }
    : { status: "ok", detail: `无发布后新触发的 SLO 告警${note}` };
}

/**
 * 一次观察的全部判据。`data` = sentry-metrics 的 collectWindow 结果；`drill` = 演练注入的判据名（只 testnet）；
 * `sloBaseline` = 发布开始时已在报的 SLO 告警。
 * @returns {{ breached: boolean, insufficient: boolean, rows: Array<{ app: string, criterion: string, status: string, detail: string }> }}
 */
export function judgeWindow(data, spec, { drill = "", sloBaseline = [] } = {}) {
  const rows = [];
  for (const [app, appData] of Object.entries(data.apps)) {
    for (const [span, stats] of Object.entries(appData.spans)) {
      rows.push({
        app,
        criterion: `spanFailure ${span}`,
        ...judgeSpanFailure(stats, spec.spanFailure),
      });
    }
    rows.push({
      app,
      criterion: "unhandledErrors",
      ...judgeUnhandledErrors(appData.errors, spec.unhandledErrors),
    });
  }
  rows.push({ app: "*", criterion: "sloAlerts", ...judgeSloAlerts(data.slo, sloBaseline) });
  if (drill) {
    const target = rows.find((r) => r.criterion.split(" ")[0] === drill);
    if (target) {
      target.status = "breach";
      target.detail = `演练注入越线（RELEASE_DRILL_CANARY_BREACH）；实测：${target.detail}`;
    } else {
      rows.push({
        app: "*",
        criterion: drill,
        status: "breach",
        detail: "演练注入越线（该判据本窗无行，补一行）",
      });
    }
  }
  return {
    breached: rows.some((r) => r.status === "breach"),
    insufficient: rows.some((r) => r.status === "insufficient"),
    rows,
  };
}

/** 解析演练开关 `<criterion>[@<percent>]`；空 = 不演练。 */
export function parseDrill(value, steps) {
  if (!value) return null;
  const [criterion, at] = String(value).split("@");
  if (!CRITERIA.includes(criterion))
    throw new UsageError(`演练判据须为 ${CRITERIA.join(" / ")}，实际：${criterion}`);
  const percent = at === undefined ? steps.find((p) => p < 100) : Number(at);
  if (!steps.includes(percent) || percent === 100)
    throw new UsageError(
      `演练档位须为观察档 ${steps.filter((p) => p < 100).join(" / ")}，实际：${at}`,
    );
  return { criterion, percent };
}

/**
 * 观察窗：每 pollSeconds 取一次数据判一次，越线立刻返回。走满 minutes 且无样本不足 → 放行；有样本不足 → 继续延长到 maxMinutes，
 * 到上限仍不足 → `held`（数据不足，停在当前档、不回退），`acceptInsufficient`（人工放行）时到上限放行并注明。
 * 走满 minutes 后取数失败 = 失败（fail-closed）；之前的中途失败只记日志继续等（Sentry 偶发 5xx 不该回退整次发布）。
 * @param {{ minutes: number, maxMinutes?: number, acceptInsufficient?: boolean, pollSeconds: number,
 *   collect: (since: Date, until: Date) => Promise<any>,
 *   judge: (data: any) => { breached: boolean, insufficient?: boolean, rows: any[] }, now?: () => number,
 *   sleep?: (ms: number) => Promise<void>, log?: (line: string) => void }} options
 * @returns {Promise<{ ok: boolean, held: boolean, reason: string, rows: any[], evaluations: number, startedAt: string,
 *   minutes: number }>}
 */
export async function observeWindow({
  minutes,
  maxMinutes = minutes,
  acceptInsufficient = false,
  pollSeconds,
  collect,
  judge,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = console.log,
}) {
  const start = now();
  const end = start + minutes * 60_000;
  const hardEnd = start + Math.max(minutes, maxMinutes) * 60_000;
  let evaluations = 0;
  let lastRows = [];
  const result = (fields) => ({
    ok: false,
    held: false,
    reason: "",
    rows: lastRows,
    evaluations,
    startedAt: new Date(start).toISOString(),
    minutes: Math.round((now() - start) / 60_000),
    ...fields,
  });
  for (;;) {
    const at = now();
    try {
      const verdict = judge(await collect(new Date(start), new Date(at)));
      evaluations += 1;
      lastRows = verdict.rows;
      if (verdict.breached) {
        const breaches = verdict.rows.filter((r) => r.status === "breach");
        return result({
          reason: `判据越线：${breaches.map((r) => `${r.app} ${r.criterion}（${r.detail}）`).join("；")}`,
        });
      }
      if (at >= end && !verdict.insufficient) return result({ ok: true });
      if (at >= hardEnd) {
        const short = verdict.rows
          .filter((r) => r.status === "insufficient")
          .map((r) => `${r.app} ${r.criterion}（${r.detail}）`)
          .join("；");
        if (acceptInsufficient)
          return result({
            ok: true,
            reason: `人工放行（accept_insufficient）：样本仍不足：${short}`,
          });
        return result({
          held: true,
          reason: `数据不足：观察 ${Math.max(minutes, maxMinutes)} 分钟仍样本不足，停在当前档：${short}`,
        });
      }
      if (at >= end) log(`⏳ 样本不足，观察窗延长（上限 ${Math.max(minutes, maxMinutes)} 分钟）`);
    } catch (error) {
      log(`⚠️ 判据取数失败：${error.message.split("\n")[0]}`);
      if (at >= end)
        return result({
          reason: `观察窗结束时判据数据取不到（fail-closed）：${error.message.split("\n")[0]}`,
        });
    }
    const until = at >= end ? hardEnd : end;
    await sleep(Math.max(0, Math.min(pollSeconds * 1000, until - now())));
  }
}

const STATUS_ICON = { ok: "✅", breach: "❌", insufficient: "⚪ 样本不足", skipped: "⏭ 不作数" };

/** 判据表（summary 用）。 */
export function criteriaRows(rows) {
  return [
    "| Worker | 判据 | 结果 | 数值 |",
    "|---|---|---|---|",
    ...rows.map(
      (r) => `| ${r.app} | ${r.criterion} | ${STATUS_ICON[r.status] ?? r.status} | ${r.detail} |`,
    ),
  ];
}

async function evaluateCli(argv) {
  const network = requireNetwork(argOf(argv, "--network"));
  const newer = argOf(argv, "--new");
  const older = argOf(argv, "--old");
  const since = Number(argOf(argv, "--since") ?? 60);
  if (!newer || !older)
    throw new UsageError(
      "用法：--evaluate --network <n> --new <release> --old <release> [--since <分钟>]",
    );
  const { collectWindow, sentryClient } = await import("./sentry-metrics.mjs");
  const spec = readCanarySpec(readJsonc(path.join(ROOT, "release.targets.json")));
  const tokenFile = path.join(os.homedir(), ".sigla/sentry/auth-token");
  const token =
    process.env.SENTRY_RELEASE_READ_TOKEN ||
    (fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, "utf8").trim() : "");
  const client = sentryClient({ token, org: process.env.SENTRY_ORG || "sigla" });
  const until = new Date();
  const data = await collectWindow(client, {
    apps: Object.keys(spec.projects),
    spec,
    network,
    newRelease: newer,
    oldRelease: older,
    since: new Date(until.getTime() - since * 60_000),
    until,
  });
  const verdict = judgeWindow(data, spec);
  console.log(criteriaRows(verdict.rows).join("\n"));
  console.log(
    verdict.breached
      ? "\n结论：越线（发布中会触发回退）"
      : verdict.insufficient
        ? "\n结论：样本不足（发布中会延长观察窗，到上限仍不足则停在当前档）"
        : "\n结论：未越线",
  );
}

async function selfTest() {
  const t = selfTester("release/canary");
  const spec = readCanarySpec(readJsonc(path.join(ROOT, "release.targets.json")));
  t.expect("仓库 canary 段合法，分档 10/50/100", spec.steps.join() === "10,50,100");
  t.expect(
    "仓库阈值 = ADR-0318 §6（×2 / +1pp / ×3 / 30 span / 200 请求 / 15 分钟，样本不足延长到 60 分钟）",
    spec.maxObserveMinutes === 60 &&
      spec.spanFailure.ratio === 2 &&
      spec.spanFailure.absolutePp === 1 &&
      spec.unhandledErrors.ratio === 3 &&
      spec.spanFailure.minSpans === 30 &&
      spec.unhandledErrors.minRequests === 200 &&
      spec.observeMinutes === 15,
  );
  t.throws("缺 canary 段抛", () => readCanarySpec({}));
  t.throws("steps 不以 100 结尾抛", () =>
    readCanarySpec({ canary: { ...rawCanary(), steps: [10, 50] } }),
  );
  t.throws("steps 非递增抛", () =>
    readCanarySpec({ canary: { ...rawCanary(), steps: [50, 10, 100] } }),
  );
  t.throws("maxObserveMinutes < observeMinutes 抛", () =>
    readCanarySpec({ canary: { ...rawCanary(), maxObserveMinutes: 10 } }),
  );
  t.throws("阈值非数抛", () =>
    readCanarySpec({
      canary: { ...rawCanary(), unhandledErrors: { ratio: "3", minRequests: 200, minErrors: 3 } },
    }),
  );

  // 分档
  const phases = canaryPhases(
    ["server", "strategy", "bot", "web"],
    new Set(["web"]),
    [10, 50, 100],
  );
  t.expect(
    `分档：Worker 按序 10 → 50 → 100，web 最后 100（${phases.map((p) => `${p.percent}:${p.apps.join("+")}`).join(" | ")}）`,
    phases.map((p) => `${p.percent}:${p.apps.join("+")}:${p.observe}`).join("|") ===
      "10:server+strategy+bot:true|50:server+strategy+bot:true|100:server+strategy+bot:false|100:web:false",
  );
  t.expect("拆分参数 10%", splitArgs("n", "o", 10).join(" ") === "n@10% o@90%");
  t.expect("拆分参数 100% 只带新版", splitArgs("n", "o", 100).join(" ") === "n@100%");
  t.throws("渐进档缺旧版本抛", () => splitArgs("n", null, 50));

  // spanFailure：越线 / 不越线 / 样本不足
  const sf = spec.spanFailure;
  t.expect(
    "span 越线：旧 1% 新 3.1%（线 max(2%, 2%)）",
    judgeSpanFailure(
      { newer: { count: 100, failureRate: 0.031 }, older: { count: 900, failureRate: 0.01 } },
      sf,
    ).status === "breach",
  );
  t.expect(
    "span 不越线：旧 1% 新 2%（= 线不算越）",
    judgeSpanFailure(
      { newer: { count: 100, failureRate: 0.02 }, older: { count: 900, failureRate: 0.01 } },
      sf,
    ).status === "ok",
  );
  t.expect(
    "span 高基线按 ×2：旧 10% 新 15% 不越线",
    judgeSpanFailure(
      { newer: { count: 100, failureRate: 0.15 }, older: { count: 900, failureRate: 0.1 } },
      sf,
    ).status === "ok",
  );
  t.expect(
    "span 低基线按 +1pp：旧 0% 新 1.5% 越线",
    judgeSpanFailure(
      { newer: { count: 100, failureRate: 0.015 }, older: { count: 900, failureRate: 0 } },
      sf,
    ).status === "breach",
  );
  t.expect(
    "span 样本不足：新 29 个不作数（哪怕全失败）",
    judgeSpanFailure(
      { newer: { count: 29, failureRate: 1 }, older: { count: 900, failureRate: 0 } },
      sf,
    ).status === "insufficient",
  );
  t.expect(
    "span 旧版样本不足同样不作数",
    judgeSpanFailure(
      { newer: { count: 100, failureRate: 1 }, older: { count: 5, failureRate: 0 } },
      sf,
    ).status === "insufficient",
  );

  // unhandledErrors：越线 / 不越线 / 样本不足
  const ue = spec.unhandledErrors;
  t.expect(
    "错误越线：新 10/300 vs 旧 9/2700（3.3% > 0.33% × 3）",
    judgeUnhandledErrors(
      { newer: { errors: 10, requests: 300 }, older: { errors: 9, requests: 2700 } },
      ue,
    ).status === "breach",
  );
  t.expect(
    "错误按流量折算不越线：新 3/300 vs 旧 27/2700（同率）",
    judgeUnhandledErrors(
      { newer: { errors: 3, requests: 300 }, older: { errors: 27, requests: 2700 } },
      ue,
    ).status === "ok",
  );
  t.expect(
    "错误数 < minErrors 不判越线：旧 0 新 2",
    judgeUnhandledErrors(
      { newer: { errors: 2, requests: 300 }, older: { errors: 0, requests: 2700 } },
      ue,
    ).status === "ok",
  );
  t.expect(
    "错误样本不足：新 199 个请求不作数",
    judgeUnhandledErrors(
      { newer: { errors: 199, requests: 199 }, older: { errors: 0, requests: 2700 } },
      ue,
    ).status === "insufficient",
  );

  // sloAlerts：只认发布开始后新触发的
  const order = { id: "1", title: "[slo] 下单 · sigla-web · 1h critical" };
  const deposit = { id: "2", title: "[slo] 入金 · sigla-web · 1h critical" };
  t.expect("SLO 发布后新触发越线", judgeSloAlerts({ firing: [order] }).status === "breach");
  t.expect("SLO 无告警不越线", judgeSloAlerts({ firing: [] }).status === "ok");
  const carried = judgeSloAlerts({ firing: [order] }, [order]);
  t.expect(
    "SLO 发布前已在报的不挡（hotfix 能发），记入明细",
    carried.status === "ok" && carried.detail.includes("发布前已在报"),
  );
  t.expect(
    "SLO 存量之外又新触发一条越线",
    judgeSloAlerts({ firing: [order, deposit] }, [order]).status === "breach",
  );

  // 整窗
  const window = {
    apps: {
      server: {
        spans: {
          "trade.sign.builder": {
            newer: { count: 50, failureRate: 0 },
            older: { count: 500, failureRate: 0 },
          },
        },
        errors: { newer: { errors: 0, requests: 400 }, older: { errors: 0, requests: 4000 } },
      },
      bot: {
        spans: {},
        errors: { newer: { errors: 0, requests: 10 }, older: { errors: 0, requests: 100 } },
      },
    },
    slo: { firing: [] },
  };
  const clean = judgeWindow(window, spec);
  t.expect("整窗：全 ok + 样本不足 = 不越线但标样本不足", !clean.breached && clean.insufficient);
  const drilled = judgeWindow(window, spec, { drill: "spanFailure" });
  t.expect(
    "演练注入 spanFailure 越线且保留实测值",
    drilled.breached && drilled.rows.find((r) => r.status === "breach").detail.includes("实测"),
  );
  t.expect(
    "演练注入无行判据补一行",
    judgeWindow({ apps: {}, slo: { firing: [] } }, spec, { drill: "unhandledErrors" }).breached,
  );
  t.expect(
    "整窗透传 SLO 基线",
    !judgeWindow({ apps: {}, slo: { firing: [order] } }, spec, { sloBaseline: [order] }).breached,
  );
  t.expect("演练开关缺省落第一观察档", parseDrill("sloAlerts", spec.steps).percent === 10);
  t.expect("演练开关指定 50 档", parseDrill("spanFailure@50", spec.steps).percent === 50);
  t.throws("演练开关不许 100 档（无观察窗）", () => parseDrill("spanFailure@100", spec.steps));
  t.throws("演练开关未知判据抛", () => parseDrill("latency", spec.steps));
  t.expect("判据表行数", criteriaRows(clean.rows).length === clean.rows.length + 2);

  // 观察窗：假时钟
  let clock = 0;
  const timing = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    log: () => {},
  };
  const enough = {
    apps: { server: window.apps.server },
    slo: { firing: [] },
  };
  let calls = 0;
  const pass = await observeWindow({
    ...timing,
    minutes: 15,
    maxMinutes: 60,
    pollSeconds: 180,
    collect: async () => {
      calls += 1;
      return enough;
    },
    judge: (d) => judgeWindow(d, spec),
  });
  t.expect(
    `观察窗样本够、走满 15 分钟放行（${calls} 次取数）`,
    pass.ok && !pass.held && clock === 15 * 60_000 && calls === 6,
  );
  // 样本不足：延长到够样本放行 / 到上限停档 / 人工放行
  clock = 0;
  calls = 0;
  const extended = await observeWindow({
    ...timing,
    minutes: 15,
    maxMinutes: 60,
    pollSeconds: 180,
    collect: async () => {
      calls += 1;
      return clock >= 21 * 60_000 ? enough : window;
    },
    judge: (d) => judgeWindow(d, spec),
  });
  t.expect(
    `样本不足延长观察，21 分钟够样本即放行（${clock / 60_000} 分钟）`,
    extended.ok && clock === 21 * 60_000,
  );
  clock = 0;
  const held = await observeWindow({
    ...timing,
    minutes: 15,
    maxMinutes: 60,
    pollSeconds: 180,
    collect: async () => window,
    judge: (d) => judgeWindow(d, spec),
  });
  t.expect(
    "到上限 60 分钟仍样本不足 = 数据不足停档（不放行、不判越线）",
    !held.ok && held.held && clock === 60 * 60_000 && held.reason.includes("数据不足"),
  );
  clock = 0;
  const accepted = await observeWindow({
    ...timing,
    minutes: 15,
    maxMinutes: 60,
    acceptInsufficient: true,
    pollSeconds: 180,
    collect: async () => window,
    judge: (d) => judgeWindow(d, spec),
  });
  t.expect(
    "人工放行：到上限仍不足放行并留痕",
    accepted.ok && !accepted.held && accepted.reason.includes("accept_insufficient"),
  );
  clock = 0;
  calls = 0;
  const early = await observeWindow({
    ...timing,
    minutes: 15,
    pollSeconds: 180,
    collect: async () => {
      calls += 1;
      return enough;
    },
    judge: (d) => judgeWindow(d, spec, { drill: calls === 2 ? "sloAlerts" : "" }),
  });
  t.expect(
    "观察窗中途越线立刻返回失败",
    !early.ok && calls === 2 && clock === 180_000 && early.reason.includes("sloAlerts"),
  );
  clock = 0;
  calls = 0;
  const flaky = await observeWindow({
    ...timing,
    minutes: 6,
    pollSeconds: 180,
    collect: async () => {
      calls += 1;
      if (calls === 1) throw new Error("Sentry 502");
      return enough;
    },
    judge: (d) => judgeWindow(d, spec),
  });
  t.expect("中途取数失败不回退，最终取到即放行", flaky.ok && calls === 3);
  clock = 0;
  const dead = await observeWindow({
    ...timing,
    minutes: 6,
    pollSeconds: 180,
    collect: async () => {
      throw new Error("Sentry 401");
    },
    judge: (d) => judgeWindow(d, spec),
  });
  t.expect("最终取数失败 = 失败（fail-closed）", !dead.ok && dead.reason.includes("fail-closed"));
  t.done();
}

function rawCanary() {
  return {
    steps: [10, 50, 100],
    observeMinutes: 15,
    maxObserveMinutes: 60,
    pollSeconds: 180,
    spanFailure: { ratio: 2, absolutePp: 1, minSpans: 30, spans: {} },
    unhandledErrors: { ratio: 3, minRequests: 200, minErrors: 3 },
    sloAlerts: { titlePrefix: "[slo] " },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(async (argv) => {
    if (argv[0] === "--self-test") return selfTest();
    if (argv[0] === "--evaluate") return evaluateCli(argv);
    throw new UsageError("用法：canary.mjs --self-test | --evaluate …");
  });
}
