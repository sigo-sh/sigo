#!/usr/bin/env node
// order.mjs — 发布顺序 = 调用依赖逆拓扑（ADR-0318 §3）。
//
//   node scripts/release/order.mjs --network <testnet|mainnet>   打印该网发布顺序
//   node scripts/release/order.mjs --self-test                  红绿环（CI fixtures 自动发现）
//
// 边 = targets.mjs 从 services 绑定解出的「调用方 → 被调方」。被调方先发；前端壳（带 assets）在全部后端之后。
// 图里有环即红；SIG-48 消环之前，现存环边写进 release.targets.json 的 cycleAllowlist（`{ from, to, reason }`，
// 断开 from → to 这条边），只许减不许增：allowlist 里的边在图里已不存在 = 红（过期条目必须删），
// 未登记的环 = 红。同层按 app 名排序，结果确定。
import { fileURLToPath } from "node:url";

import { argOf, main, requireNetwork, selfTester } from "./lib.mjs";
import { loadTargets } from "./targets.mjs";

/**
 * @param {Array<{ app: string, calls: string[], frontend?: boolean }>} targets
 * @param {Array<{ from: string, to: string, reason?: string }>} cycleAllowlist
 * @returns {{ order: string[], errors: string[] }}
 */
export function releaseOrder(targets, cycleAllowlist = []) {
  const errors = [];
  const apps = new Set(targets.map((t) => t.app));
  const edges = new Map(targets.map((t) => [t.app, new Set(t.calls.filter((c) => apps.has(c)))]));

  for (const { from, to, reason } of cycleAllowlist) {
    if (!reason) errors.push(`cycleAllowlist ${from} → ${to} 没写理由`);
    if (!edges.get(from)?.has(to)) {
      errors.push(`cycleAllowlist ${from} → ${to} 在调用图里已不存在：删掉这条（只许减不许增）`);
      continue;
    }
    edges.get(from).delete(to);
  }

  // Kahn：每轮取「被调方都已排好」的目标；后端先、前端后，同层按名字。
  const order = [];
  const done = new Set();
  const pending = new Set(apps);
  const frontend = new Set(targets.filter((t) => t.frontend).map((t) => t.app));
  while (pending.size > 0) {
    // 前端只在后端全部排完后才出队：保证 web 在全部 Worker 之后。
    const backends = [...pending].filter((app) => !frontend.has(app));
    const pool = new Set(backends.length > 0 ? backends : pending);
    const ready = [...pool]
      .filter((app) => [...edges.get(app)].every((callee) => done.has(callee)))
      .sort();
    if (ready.length === 0) {
      errors.push(
        `调用图有未登记的环：${describeCycle(edges, pool)}（消环或写进 release.targets.json cycleAllowlist）`,
      );
      break;
    }
    for (const app of ready) {
      order.push(app);
      done.add(app);
      pending.delete(app);
    }
  }
  return { order, errors };
}

function describeCycle(edges, pending) {
  // 从任一待排节点沿边走，必然回到走过的节点。
  const path = [];
  let node = [...pending][0];
  const seen = new Map();
  while (!seen.has(node)) {
    seen.set(node, path.length);
    path.push(node);
    node = [...edges.get(node)].find((next) => pending.has(next));
    // 后端调前端壳（不该有）时走不回来：直接报卡住的那一串。
    if (node === undefined) return `${path.join(" → ")} → （调用了前端壳）`;
  }
  return [...path.slice(seen.get(node)), node].join(" → ");
}

function cli(argv) {
  if (argv[0] === "--self-test") return selfTest();
  const network = requireNetwork(argOf(argv, "--network"));
  const { targets, errors, spec } = loadTargets(network);
  const result = releaseOrder(targets, spec.cycleAllowlist);
  const all = [...errors, ...result.errors];
  if (all.length > 0) throw new Error(`order 闸：\n  - ${all.join("\n  - ")}`);
  console.log(result.order.join(" → "));
}

// ── 红绿环 ──────────────────────────────────────────────────────────────

function selfTest() {
  const t = selfTester("release/order");
  // 现网形状：server ↔ bot、bot ↔ strategy、strategy → server，web 无绑定。
  const shape = [
    { app: "bot", calls: ["server", "strategy"] },
    { app: "server", calls: ["bot"] },
    { app: "strategy", calls: ["bot", "server"] },
    { app: "web", calls: [], frontend: true },
  ];
  const allow = [
    { from: "server", to: "bot", reason: "r" },
    { from: "strategy", to: "bot", reason: "r" },
  ];
  const ok = releaseOrder(shape, allow);
  t.expect(
    `被调方先、web 最后：${ok.order.join(",")}`,
    ok.errors.length === 0 && ok.order.join() === "server,strategy,bot,web",
  );

  const unlisted = releaseOrder(shape, allow.slice(0, 1));
  t.expect(
    "环不在 allowlist 红",
    unlisted.errors.some((e) => e.includes("未登记的环") && e.includes("bot")),
  );
  const stale = releaseOrder([{ app: "a", calls: [] }], [{ from: "a", to: "b", reason: "r" }]);
  t.expect(
    "allowlist 过期条目红（只许减不许增）",
    stale.errors.some((e) => e.includes("已不存在")),
  );
  const noReason = releaseOrder(
    [
      { app: "a", calls: ["b"] },
      { app: "b", calls: ["a"] },
    ],
    [{ from: "a", to: "b" }],
  );
  t.expect(
    "allowlist 无理由红",
    noReason.errors.some((e) => e.includes("没写理由")),
  );

  const chain = releaseOrder([
    { app: "web", calls: [], frontend: true },
    { app: "c", calls: ["b"] },
    { app: "b", calls: ["a"] },
    { app: "a", calls: [] },
    { app: "execution", calls: [] },
  ]);
  t.expect(
    `链式依赖 + 新 Worker 自动纳入：${chain.order.join(",")}`,
    chain.order.join() === "a,execution,b,c,web",
  );

  const real = loadTargets("testnet");
  const realOrder = releaseOrder(real.targets, real.spec.cycleAllowlist);
  const at = (app) => realOrder.order.indexOf(app);
  t.expect(
    `真仓库 testnet 无环、无错：${realOrder.errors.join("；") || "无"}`,
    realOrder.errors.length === 0,
  );
  t.expect(
    `真仓库 testnet 覆盖全部目标：${realOrder.order.join(",")}`,
    realOrder.order.length === real.targets.length,
  );
  t.expect(
    `真仓库 testnet：server 先于 web（${realOrder.order.join(",")}）`,
    at("server") >= 0 && at("server") < at("web"),
  );
  t.expect(
    `真仓库 testnet：execution 先于 bot / strategy（SIG-88，${realOrder.order.join(",")}）`,
    at("execution") >= 0 && at("execution") < at("bot") && at("execution") < at("strategy"),
  );
  t.expect(
    `真仓库 testnet：ops 晚于 server（${realOrder.order.join(",")}）`,
    at("ops") >= 0 && at("server") < at("ops"),
  );
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(cli);
