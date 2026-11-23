#!/usr/bin/env node
// drift.mjs — 线上漂移对账（ADR-0318 §7，取代 apps/server 的 deployDrift.ts）。
//
//   node scripts/release/drift.mjs --network <testnet|mainnet> [--recheck-seconds 120]
//   node scripts/release/drift.mjs --self-test
//
// 对发现集里该网的每个上线目标，读公开探针（Worker `/version` 的 versionId、web `version.json` 的 release），与最近一条
// 成功 GitHub Deployment 的 payload 比；不一致 = 有人绕过管线部署 / 回滚，或发布半途。为不在发布进行中误报：发现漂移先查该网有无进行中（运行 / 排队）的
// 发布 run，有就跳过本轮、在 summary 标出（发布约 20 分钟，Deployment 只在终态才记，拉长复核窗口治不了）；没有再等
// `--recheck-seconds` 复核一次（覆盖「刚发完、记录与探针的瞬时错位」），仍不一致才发飞书并退出 1。
//
// 与 ADR-0318 §7 原文的偏差（SIG-74）：不读 CF API、只读公开探针——探针回的就是接请求的版本 id，testnet 恒 100% 部署时与
// active deployment 等价；这样对账不需要 Cloudflare token，能跑在自建 runner 上，不吃托管分钟（每 30 分钟一次的托管 job
// 按分钟取整一月约 1440 分钟，超出 Free 额度，ADR-0334 Context）。mainnet 渐进部署（SIG-85）时两版并存，届时改读 CF API。
import { fileURLToPath } from "node:url";

import { inflightReleases, latestSuccess } from "./deployments.mjs";
import {
  argOf,
  feishu,
  feishuSign,
  main,
  requireNetwork,
  runUrl,
  selfTester,
  summary,
} from "./lib.mjs";
import { loadTargets } from "./targets.mjs";

/**
 * @param {{ release?: string, workers?: Record<string, { versionId: string | null }> } | null} payload
 * @param {Array<{ app: string, frontend: boolean, body: any, error?: string }>} observations
 * @returns {Array<{ app: string, expected: string, actual: string }>}
 */
export function driftOf(payload, observations) {
  const drifted = [];
  for (const o of observations) {
    if (!payload) {
      drifted.push({ app: o.app, expected: "（无成功 Deployment）", actual: describe(o) });
      continue;
    }
    if (o.frontend) {
      if (String(o.body?.release ?? "") !== String(payload.release)) {
        drifted.push({ app: o.app, expected: `release ${payload.release}`, actual: describe(o) });
      }
      continue;
    }
    const expected = payload.workers?.[o.app]?.versionId;
    if (!expected)
      drifted.push({ app: o.app, expected: "（最近成功发布里没有这个目标）", actual: describe(o) });
    else if (o.body?.versionId !== expected)
      drifted.push({ app: o.app, expected, actual: describe(o) });
  }
  return drifted;
}

function describe(o) {
  if (o.error) return `探针失败：${o.error}`;
  return o.frontend
    ? `release ${o.body?.release ?? "null"}`
    : `${o.body?.versionId ?? "null"}（release ${o.body?.release ?? "null"}）`;
}

async function observe(targets) {
  return Promise.all(
    targets.map(async (t) => {
      try {
        const response = await fetch(`${t.probe}?drift=${Date.now()}`, {
          headers: { "cache-control": "no-cache" },
        });
        if (!response.ok)
          return { app: t.app, frontend: t.frontend, body: null, error: `HTTP ${response.status}` };
        return { app: t.app, frontend: t.frontend, body: await response.json() };
      } catch (error) {
        return { app: t.app, frontend: t.frontend, body: null, error: error.message };
      }
    }),
  );
}

async function check(network, targets) {
  const record = await latestSuccess(network);
  const drifted = driftOf(record?.payload ?? null, await observe(targets));
  return { record, drifted };
}

async function cli(argv) {
  if (argv[0] === "--self-test") return selfTest();
  const network = requireNetwork(argOf(argv, "--network"));
  const recheckSeconds = Number(argOf(argv, "--recheck-seconds") ?? 120);
  const { targets, errors } = loadTargets(network);
  if (errors.length > 0) throw new Error(`targets 闸：\n  - ${errors.join("\n  - ")}`);

  let { record, drifted } = await check(network, targets);
  if (drifted.length > 0) {
    const live = await inflightReleases(network);
    if (live.length > 0) return skipForInflight(network, drifted, live);
    if (recheckSeconds > 0) {
      console.log(`发现 ${drifted.length} 处不一致，${recheckSeconds}s 后复核…`);
      await new Promise((resolve) => setTimeout(resolve, recheckSeconds * 1000));
      ({ record, drifted } = await check(network, targets));
      if (drifted.length > 0) {
        // 复核窗口内可能又起了一轮发布
        const liveNow = await inflightReleases(network);
        if (liveNow.length > 0) return skipForInflight(network, drifted, liveNow);
      }
    }
  }
  const head = `### ${network} 漂移对账：基准 ${record ? `Deployment ${record.id}（release ${record.payload?.release}，\`${String(record.sha).slice(0, 12)}\`）` : "无成功 Deployment"}`;
  if (drifted.length === 0) {
    summary([head, "", `✅ ${targets.map((t) => t.app).join(" / ")} 全部与最近成功发布一致`]);
    console.log(`✓ ${network} 无漂移`);
    return;
  }
  summary([
    head,
    "",
    "| 目标 | 期望 | 线上 |",
    "|---|---|---|",
    ...drifted.map((d) => `| ${d.app} | \`${d.expected}\` | \`${d.actual}\` |`),
  ]);
  await feishu(
    [
      `【Sigla 线上漂移】${network}：${drifted.length} 个目标与最近成功发布不一致`,
      ...drifted.map((d) => `· ${d.app}：期望 ${d.expected}，线上 ${d.actual}`),
      `基准：${record ? `release ${record.payload?.release}（${String(record.sha).slice(0, 12)}）` : "无"}`,
      runUrl(),
    ].join("\n"),
  );
  throw new Error(`${network} 漂移：${drifted.map((d) => d.app).join(", ")}`);
}

function skipForInflight(network, drifted, live) {
  summary([
    `### ${network} 漂移对账：⏭ 跳过本轮（发布进行中）`,
    "",
    `有 ${live.length} 个发布 run 未结束，线上与上一条成功 Deployment 的差异（${drifted.map((d) => d.app).join(" / ")}）属发布半途，不告警：`,
    ...live.map((r) => `- ${r.status}：${r.url}（\`${String(r.sha).slice(0, 12)}\`）`),
  ]);
  console.log(`⏭ ${network} 发布进行中（${live.map((r) => r.id).join(", ")}），跳过本轮对账`);
}

function selfTest() {
  const t = selfTester("release/drift");
  const payload = {
    release: "42",
    workers: { server: { versionId: "s1" }, bot: { versionId: "b1" } },
  };
  const fine = [
    { app: "server", frontend: false, body: { ok: true, versionId: "s1", release: "42" } },
    { app: "bot", frontend: false, body: { ok: true, versionId: "b1", release: "42" } },
    { app: "web", frontend: true, body: { ok: true, release: "42" } },
  ];
  t.expect("全部一致无漂移", driftOf(payload, fine).length === 0);
  const rolledBack = fine.map((o) =>
    o.app === "bot" ? { ...o, body: { ok: true, versionId: "b0", release: "41" } } : o,
  );
  t.expect(
    "手动回滚一个 Worker = 漂移",
    driftOf(payload, rolledBack)
      .map((d) => d.app)
      .join() === "bot",
  );
  const webOld = fine.map((o) =>
    o.app === "web" ? { ...o, body: { ok: true, release: "41" } } : o,
  );
  t.expect(
    "web release 不符 = 漂移",
    driftOf(payload, webOld)
      .map((d) => d.app)
      .join() === "web",
  );
  const newTarget = [
    ...fine,
    { app: "execution", frontend: false, body: { ok: true, versionId: "e1", release: "42" } },
  ];
  t.expect(
    "新目标不在最近成功发布里 = 漂移",
    driftOf(payload, newTarget)
      .map((d) => d.app)
      .join() === "execution",
  );
  const down = fine.map((o) => (o.app === "server" ? { ...o, body: null, error: "HTTP 503" } : o));
  t.expect("探针失败 = 漂移（带原因）", driftOf(payload, down)[0]?.actual.includes("503"));
  t.expect("没有成功 Deployment = 全部漂移", driftOf(null, fine).length === 3);
  const sign = feishuSign("secret", "1700000000");
  t.expect(
    "飞书签名：base64 的 HMAC-SHA256、同输入稳定",
    /^[A-Za-z0-9+/]{43}=$/.test(sign) &&
      sign === feishuSign("secret", "1700000000") &&
      sign !== feishuSign("secret", "1700000001"),
  );
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(cli);
