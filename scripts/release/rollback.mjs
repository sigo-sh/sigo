#!/usr/bin/env node
// rollback.mjs — 回退（ADR-0318 §4 / §5）：按发布顺序的**反序**（调用方先回）把 Worker 回到上一条成功 Deployment 的版本。
//
//   node scripts/release/rollback.mjs --network <testnet|mainnet> [--to <GitHub Deployment id>]
//       手动回退整网到某条成功 Deployment（缺省 = 最近一条成功）。需 CLOUDFLARE_API_TOKEN / _ACCOUNT_ID + GH_TOKEN，只在托管 runner 跑。
//   node scripts/release/rollback.mjs --self-test
//
// 手动回退（release.yml `action: rollback`，ADR-0318 §5）走完记一条 success Deployment（payload = 目标那条的 workers，
// 带 rolledBackTo），让「线上 = 最近成功 Deployment」继续成立（漂移对账、下次发布的回退基准都读它），并发飞书。
// 前滚 = 照常重发新的提交。
//
// 回退 = 新建一次「指定版本 100%」的部署（CF API，同 `wrangler rollback`），只回代码与配置，不回 D1（expand 迁移向后兼容）；
// 跨 DO 生命周期变更的回退会被 CF 拒，报出来由人处理。
// 越过 contract 迁移的手动回退拒绝（checkPastContract，ADR-0364，SIG-46 review Y4）：D1 不跟着回，目标代码若早于某个已执行的 contract
// 迁移（DROP / RENAME），回去就撞已删的 schema。判据是 Deployment payload 的 `d1`（每库 `code` = 代码随附的最大迁移编号、
// `contracts` = 已执行的 contract 编号，deploy.mjs 记）；回退记录的 `d1` 取目标的 code、当前与目标 contracts 的并集（schema 不回）。
import { fileURLToPath } from "node:url";

import { activeVersion } from "./confirm.mjs";
import { latestSuccess, recordDeployment } from "./deployments.mjs";
import {
  argOf,
  cfApi,
  feishu,
  ghApi,
  main,
  requireNetwork,
  runUrl,
  selfTester,
  summary,
  UsageError,
} from "./lib.mjs";
import { releaseOrder } from "./order.mjs";
import { loadTargets } from "./targets.mjs";

/**
 * 回退计划：反序；没有可回的版本（首发）或已经在目标版本上的跳过并注明。
 * @param {Array<{ app: string, worker: string, current: string | null, previous: string | null }>} deployed 按发布顺序
 */
export function rollbackPlan(deployed) {
  return [...deployed].reverse().map((step) => {
    if (!step.previous)
      return { ...step, action: "skip", note: "无上一成功版本（首发），无从回退" };
    if (step.current === step.previous)
      return { ...step, action: "skip", note: "已在上一成功版本" };
    return { ...step, action: "rollback", note: "" };
  });
}

/** 执行回退计划；单个失败不中断其余（尽量回干净），返回每步结果。 */
export async function executeRollback(plan, message) {
  const results = [];
  for (const step of plan) {
    if (step.action !== "rollback") {
      results.push({ ...step, ok: true });
      continue;
    }
    try {
      await cfApi(`/workers/scripts/${step.worker}/deployments`, {
        method: "POST",
        body: {
          strategy: "percentage",
          versions: [{ version_id: step.previous, percentage: 100 }],
          annotations: { "workers/message": message.slice(0, 100) },
        },
      });
      console.log(`↩ ${step.app}（${step.worker}）→ ${step.previous}`);
      results.push({ ...step, ok: true });
    } catch (error) {
      console.error(`✗ 回退 ${step.app} 失败：${error.message}`);
      results.push({ ...step, ok: false, note: error.message.split("\n")[0] });
    }
  }
  return results;
}

/**
 * 手动回退目标的闸：须是该网的、曾记 success 的 Deployment（回到失败那条 = 回到坏版本）。`states` = 它的全部 status
 * （新在前）；记 success 时带 auto_inactive，后续成功发布会把它标 inactive，故看历史里有无 success，不看最新一条。
 * @returns {string[]} 违规描述
 */
export function checkRollbackTarget(record, states, network) {
  const errors = [];
  if (record.environment !== network)
    errors.push(`Deployment ${record.id} 属于 ${record.environment}，不是 ${network}`);
  if (!states.includes("success"))
    errors.push(
      `Deployment ${record.id} 从未成功（状态 ${states.join(" ← ") || "无"}），只能回到成功过的`,
    );
  if (!record.payload?.workers || Object.keys(record.payload.workers).length === 0)
    errors.push(`Deployment ${record.id} 的 payload 没有 workers 版本表`);
  return errors;
}

/**
 * 手动回退越过 contract 迁移的闸。`current` / `target` = 两条 Deployment payload 的 `d1`。当前没有 `d1`（本闸之前的记录）判不了、
 * 放行；当前某库有 contract 而目标没有 `d1` 记录 = 判不了是否越过，拒。目标 `d1` 里没有该库 = 目标代码不用这个库，放行。
 * @param {Record<string, { code: number, contracts: number[] }> | undefined} current
 * @param {Record<string, { code: number, contracts: number[] }> | undefined} target
 * @returns {string[]} 违规描述
 */
export function checkPastContract(current, target) {
  const errors = [];
  for (const [db, level] of Object.entries(current ?? {})) {
    const contracts = level?.contracts ?? [];
    if (contracts.length === 0) continue;
    if (!target) {
      errors.push(
        `${db}：已执行 contract 迁移 ${contracts.join(", ")}，目标 Deployment 没有迁移级别记录，判不了回去是否撞已删的 schema`,
      );
      continue;
    }
    const code = target[db]?.code;
    if (code === undefined) continue;
    const past = contracts.filter((n) => n > code);
    if (past.length > 0)
      errors.push(
        `${db}：目标代码只到迁移 ${code}，之后已执行 contract 迁移 ${past.join(", ")}（D1 不回退，旧代码会撞已删的 schema）：改为前滚修复`,
      );
  }
  return errors;
}

/** 回退记录的 `d1`：代码级别取目标，已执行的 contract 取当前与目标的并集（D1 不回）。 */
export function rolledBackLevels(current, target) {
  const dbs = new Set([...Object.keys(current ?? {}), ...Object.keys(target ?? {})]);
  return Object.fromEntries(
    [...dbs].map((db) => [
      db,
      {
        code: target?.[db]?.code ?? 0,
        contracts: [
          ...new Set([...(current?.[db]?.contracts ?? []), ...(target?.[db]?.contracts ?? [])]),
        ].sort((a, b) => a - b),
      },
    ]),
  );
}

export function rollbackRows(results) {
  return [
    "| Worker | 回退 | 目标版本 | 备注 |",
    "|---|---|---|---|",
    ...results.map(
      (r) =>
        `| ${r.app} | ${r.action === "skip" ? "—" : r.ok ? "✅" : "❌"} | \`${r.previous ?? "-"}\` | ${r.note} |`,
    ),
  ];
}

async function cli(argv) {
  if (argv[0] === "--self-test") return selfTest();
  const network = requireNetwork(argOf(argv, "--network"));
  const to = argOf(argv, "--to");
  if (to && !/^\d+$/.test(to)) throw new UsageError(`--to 须为 GitHub Deployment id，实际：${to}`);
  let record;
  if (to) {
    const raw = await ghApi(`/deployments/${to}`);
    const statuses = await ghApi(`/deployments/${to}/statuses?per_page=100`);
    record = {
      id: raw.id,
      sha: raw.sha,
      environment: raw.environment,
      payload: typeof raw.payload === "string" ? JSON.parse(raw.payload || "{}") : raw.payload,
    };
    const errors = checkRollbackTarget(
      record,
      (statuses ?? []).map((s) => s.state),
      network,
    );
    if (errors.length > 0) throw new Error(`回退目标不合法：\n  - ${errors.join("\n  - ")}`);
  }
  const current = await latestSuccess(network);
  if (!to) {
    record = current;
    if (!record) throw new Error(`${network} 没有成功的 Deployment 可回`);
  }
  const payload = record.payload;
  const pastContract = checkPastContract(current?.payload?.d1, payload.d1);
  if (pastContract.length > 0)
    throw new Error(`回退目标越过已执行的 contract 迁移：\n  - ${pastContract.join("\n  - ")}`);
  const { targets, spec } = loadTargets(network);
  const { order } = releaseOrder(targets, spec.cycleAllowlist);
  const deployed = [];
  for (const app of order) {
    const target = targets.find((t) => t.app === app);
    deployed.push({
      app,
      worker: target.worker,
      current: await activeVersion(target.worker),
      previous: payload.workers?.[app]?.versionId ?? null,
    });
  }
  const results = await executeRollback(
    rollbackPlan(deployed),
    `manual rollback to release ${payload.release}`,
  );
  const ok = results.every((r) => r.ok);
  let recorded = "未记（有 Worker 回退失败，线上不等于任何一条 Deployment）";
  if (ok) {
    const environmentUrl = new URL(spec.probes.web?.[network] ?? "https://sigla.pro").origin;
    recorded = `${await recordDeployment({
      environment: network,
      sha: record.sha,
      state: "success",
      description: `manual rollback to release ${payload.release}（Deployment ${record.id}）`,
      environmentUrl,
      payload: {
        ...payload,
        d1: rolledBackLevels(current?.payload?.d1, payload.d1),
        rolledBackTo: record.id,
      },
    })}（success）`;
  }
  summary([
    `### 手动回退 ${network} → release ${payload.release}（Deployment ${record.id}，\`${String(record.sha).slice(0, 12)}\`）`,
    "",
    ...rollbackRows(results),
    "",
    `- GitHub Deployment：${recorded}`,
  ]);
  await feishu(
    [
      `【Sigla 手动回退】${network} → release ${payload.release}（${String(record.sha).slice(0, 12)}）`,
      `结果：${results.map((r) => `${r.app}${r.action === "skip" ? "（跳过）" : r.ok ? "✓" : "✗"}`).join(" ")}`,
      runUrl(),
    ].join("\n"),
  ).catch(() => {});
  if (!ok) throw new Error("部分 Worker 回退失败，见 summary");
}

function selfTest() {
  const t = selfTester("release/rollback");
  const plan = rollbackPlan([
    { app: "server", worker: "s", current: "s2", previous: "s1" },
    { app: "strategy", worker: "st", current: "st1", previous: "st1" },
    { app: "bot", worker: "b", current: "b2", previous: null },
    { app: "web", worker: "w", current: "w2", previous: "w1" },
  ]);
  t.expect(
    `反序（调用方先回）：${plan.map((p) => p.app).join(",")}`,
    plan.map((p) => p.app).join() === "web,bot,strategy,server",
  );
  t.expect("首发无上一版本跳过", plan.find((p) => p.app === "bot").action === "skip");
  t.expect("已在目标版本跳过", plan.find((p) => p.app === "strategy").action === "skip");
  t.expect(
    "其余回退到上一成功版本",
    plan
      .filter((p) => p.action === "rollback")
      .map((p) => p.previous)
      .join() === "w1,s1",
  );
  t.expect("summary 表头 + 行数", rollbackRows(plan.map((p) => ({ ...p, ok: true }))).length === 6);
  const good = {
    id: 7,
    environment: "mainnet",
    payload: { release: "41", workers: { server: { versionId: "s1" } } },
  };
  t.expect(
    "回退目标：同网 success 合法",
    checkRollbackTarget(good, ["success"], "mainnet").length === 0,
  );
  t.expect(
    "回退目标：成功后被后续发布标 inactive 仍合法",
    checkRollbackTarget(good, ["inactive", "success"], "mainnet").length === 0,
  );
  t.expect("回退目标：跨网拒", checkRollbackTarget(good, ["success"], "testnet").length === 1);
  t.expect(
    "回退目标：failure 那条拒",
    checkRollbackTarget(good, ["failure"], "mainnet").length === 1,
  );
  t.expect(
    "回退目标：payload 无版本表拒",
    checkRollbackTarget({ ...good, payload: {} }, ["success"], "mainnet").length === 1,
  );
  // 越过 contract 迁移
  const now = { "server/USER_DB": { code: 7, contracts: [3, 6] } };
  t.expect(
    "越过 contract：目标代码到 6 及之后放行",
    checkPastContract(now, { "server/USER_DB": { code: 6, contracts: [3, 6] } }).length === 0,
  );
  t.expect(
    "越过 contract：目标代码只到 5、之后执行过 contract 6 拒",
    checkPastContract(now, { "server/USER_DB": { code: 5, contracts: [3] } })[0]?.includes("6") ===
      true,
  );
  t.expect(
    "越过 contract：目标无 d1 记录拒（判不了）",
    checkPastContract(now, undefined).length === 1,
  );
  t.expect(
    "越过 contract：当前无 d1 记录 / 无 contract / 目标不用该库放行",
    checkPastContract(undefined, undefined).length === 0 &&
      checkPastContract({ "server/USER_DB": { code: 7, contracts: [] } }, undefined).length === 0 &&
      checkPastContract(now, { "server/BILLING_DB": { code: 1, contracts: [] } }).length === 0,
  );
  t.expect(
    "回退记录的 d1：code 取目标、contracts 取并集",
    JSON.stringify(rolledBackLevels(now, { "server/USER_DB": { code: 6, contracts: [3] } })) ===
      JSON.stringify({ "server/USER_DB": { code: 6, contracts: [3, 6] } }),
  );
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(cli);
