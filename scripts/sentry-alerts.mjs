#!/usr/bin/env node
/* eslint-disable no-console -- CLI 脚本，console 即输出手段 */
// Sentry 告警即代码（ADR-0317 §6，SIG-60）：把 `docs/agents/slo.md` 的告警表幂等同步到 Sentry。
//
//   node scripts/sentry-alerts.mjs --dry-run                打印期望规则表（= slo.md 告警表）与要做的增 / 改 / 删
//   node scripts/sentry-alerts.mjs                          真同步：只动名字以 `[slo] ` 开头的规则，其余不碰
//   node scripts/sentry-alerts.mjs --env-override '<规则名>=testnet'   临时把一条规则改指 testnet（验收触发用），再跑一次不带参数即复原
//   node scripts/sentry-alerts.mjs --self-test              红绿环：规则表与 slo.md 逐行一致（CI fixtures 自动发现）
//
// 凭据：`SENTRY_AUTH_TOKEN`（缺省读 ~/.sigla/sentry/auth-token，只按变量名读、不打印），org 取 `SENTRY_ORG`（缺省 `sigla`）。
// 通知动作：恒有「邮件给活跃成员」，外加一条内部集成的 webhook 动作（经 `POST /api/ops/v1/alerts/sentry` 中继转飞书）。
// 集成 id 缺省取 `ALERT_APP_IDS[ALERT_RELAY]`；`SENTRY_ALERT_APP_ID` 可临时覆盖，设成空串 = 只发邮件。
//
// Sentry 新告警引擎（2026 起）：规则 = 监控器（detector，`metric_issue`）+ 告警（workflow）。旧 `alert-rules` API 已 404。
// 免费 Developer 档实测可建 span `failure_rate()` 的 metric 监控器（events_analytics_platform 数据集）。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// 飞书中继的 Sentry 内部集成（Alert Rule Action，webhook → `https://<api 主机>/api/ops/v1/alerts/sentry`）。
// 各自的 client secret 录在对应 server Worker 的 `SENTRY_WEBHOOK_SECRET`。
const ALERT_APP_IDS = { testnet: "192650", mainnet: "192667" };
// 规则都看 mainnet 环境；中继代码随 mainnet 发版上 `api.sigla.pro` 之前先走 testnet 中继（同一个飞书群），上线后改成 "mainnet" 再同步一次。
const ALERT_RELAY = "testnet";
const alertAppId = () => process.env.SENTRY_ALERT_APP_ID ?? ALERT_APP_IDS[ALERT_RELAY];

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SLO_DOC = join(ROOT, "docs/agents/slo.md");
const API = "https://sentry.io/api/0";
export const MANAGED_PREFIX = "[slo] ";
export const WORKFLOW_NAME = `${MANAGED_PREFIX}运营告警`;
export const NEW_ISSUE_WORKFLOW_NAME = `${MANAGED_PREFIX}新 issue`;
/** 优先级：75 = high（critical），50 = low（warning），0 = resolved。 */
const PRIORITY = { critical: 75, warning: 50 };
/**
 * 客户端 SLO 只在 web / mobile 两个项目建监控器：免费档 metric 监控器上限 20 条（实测 `Used 20/20 of allowed metric_issue
 * monitors.`），三端 × 两档放不下。桌面渲染层同一套代码（上报到 sigla-desktop），在 Explore 里按同一查询看。
 */
const CLIENT_PROJECTS = ["sigla-web", "sigla-mobile"];
/** 免费档 metric 监控器上限。 */
export const METRIC_MONITOR_QUOTA = 20;

/** SLO 表（与 slo.md「目标」表同源；可用性 = 1 − 失败 span / 全部 span）。 */
export const SLOS = [
  {
    span: "trade.order.submit",
    label: "下单",
    projects: CLIENT_PROJECTS,
    availability: "99.5%",
    p95: "2s",
  },
  {
    span: "trade.sign.agent_approve",
    label: "agent 审批",
    projects: CLIENT_PROJECTS,
    availability: "99.5%",
    p95: "2s",
  },
  {
    span: "funding.deposit.submit",
    label: "入金",
    projects: CLIENT_PROJECTS,
    availability: "99.5%",
    p95: "2s",
  },
  {
    span: "trade.sign.builder",
    label: "builder 签名",
    projects: ["sigla-server"],
    availability: "99.9%",
    p95: "300ms",
  },
  {
    span: "bot.approval.settle",
    label: "审批结算",
    projects: ["sigla-bot"],
    availability: "99.5%",
    p95: "—",
  },
];

/** 每条 SLO 两档：10 分钟失败率 > 5% 为 critical，1 小时 > 1% 为 warning。 */
const TIERS = [
  { window: 600, threshold: 0.05, level: "critical" },
  { window: 3600, threshold: 0.01, level: "warning" },
];

const SELF_TEST_PROJECTS = [
  "sigla-web",
  "sigla-mobile",
  "sigla-desktop",
  "sigla-server",
  "sigla-bot",
  "sigla-strategy",
];

/** 死信监控器：每个会产生死信事件的 Worker 项目一条。 */
const DEAD_LETTER_MONITORS = [
  {
    name: "push 死信",
    project: "sigla-server",
    query: "error.type:[PushConsumerFailed,OutboxDeadLetter]",
  },
  { name: "outbox 死信", project: "sigla-bot", query: "error.type:OutboxDeadLetter" },
  { name: "outbox 死信", project: "sigla-strategy", query: "error.type:OutboxDeadLetter" },
];

const windowLabel = (seconds) => (seconds % 3600 === 0 ? `${seconds / 3600}h` : `${seconds / 60}m`);

function staticConditions(threshold, level) {
  return [
    { type: "gt", comparison: threshold, conditionResult: PRIORITY[level] },
    { type: "lte", comparison: threshold, conditionResult: 0 },
  ];
}

/** 期望的全部监控器。`environment` 缺省 mainnet（SLO 只看 mainnet）；`overrides` 按规则名换环境。 */
export function desiredDetectors(overrides = new Map()) {
  const detectors = [];
  for (const slo of SLOS) {
    for (const project of slo.projects) {
      for (const tier of TIERS) {
        const name = `${MANAGED_PREFIX}${slo.span} · ${project} · ${windowLabel(tier.window)} ${tier.level}`;
        detectors.push({
          name,
          project,
          level: tier.level,
          summary: `失败率 > ${tier.threshold * 100}%`,
          dataSource: {
            aggregate: "failure_rate()",
            dataset: "events_analytics_platform",
            eventTypes: ["trace_item_span"],
            query: `span.name:${slo.span}`,
            queryType: 1,
            timeWindow: tier.window,
            environment: overrides.get(name) ?? "mainnet",
          },
          conditions: staticConditions(tier.threshold, tier.level),
          config: { detectionType: "static" },
        });
      }
    }
  }
  // 死信：任一条进死信即告警。server = Queue 消费第 5 次失败 / DO outbox 死信（SIG-56）；bot / strategy = 各自所有者 DO
  // 的 outbox 死信（`reportDeadLetter`，事件报到各自项目，SIG-45 review #8）。每项目一条，共 3 条，计入免费档 20 条名额。
  for (const { name, project, query } of DEAD_LETTER_MONITORS) {
    const fullName = `${MANAGED_PREFIX}${name} · ${project} · 1h warning`;
    detectors.push({
      name: fullName,
      project,
      level: "warning",
      summary: "死信事件 > 0",
      dataSource: {
        aggregate: "count()",
        dataset: "events",
        eventTypes: ["error"],
        query,
        queryType: 0,
        timeWindow: 3600,
        environment: overrides.get(fullName) ?? "mainnet",
      },
      conditions: staticConditions(0, "warning"),
      config: { detectionType: "static" },
    });
  }
  return detectors;
}

/** 规则表的一行（slo.md「告警规则」表逐行与之一致）。 */
export function renderRow(detector) {
  const ds = detector.dataSource;
  return `| ${detector.name} | ${detector.project} | \`${ds.aggregate}\` | \`${ds.query || "*"}\` | ${windowLabel(ds.timeWindow)} | ${detector.summary} | ${ds.environment} |`;
}

/** SLO 目标表的一行（slo.md「目标」表逐行与之一致）。 */
export function renderTargetRow(slo) {
  const p95 = slo.p95 === "—" ? "—" : `≤ ${slo.p95}`;
  return `| ${slo.label} | \`${slo.span}\` | ${slo.projects.join(" / ")} | ≥ ${slo.availability} | ${p95} |`;
}

function managedRowsIn(markdown) {
  return markdown.split("\n").filter((line) => line.startsWith(`| ${MANAGED_PREFIX}`));
}

/** slo.md 与期望规则表的差异（空 = 一致）。 */
export function diffAgainstDoc(markdown, detectors) {
  const expected = detectors.map(renderRow);
  const actual = managedRowsIn(markdown);
  const missing = expected.filter((row) => !actual.includes(row));
  const extra = actual.filter((row) => !expected.includes(row));
  const lines = markdown.split("\n");
  const targets = SLOS.map(renderTargetRow).filter((row) => !lines.includes(row));
  return [
    ...missing.map((row) => `slo.md 缺：${row}`),
    ...extra.map((row) => `slo.md 多：${row}`),
    ...targets.map((row) => `slo.md 目标表缺：${row}`),
  ];
}

function detectorBody(detector, workflowIds) {
  return {
    name: detector.name,
    type: "metric_issue",
    enabled: true,
    ...(workflowIds && { workflowIds }),
    dataSources: [detector.dataSource],
    conditionGroup: { logicType: "any", conditions: detector.conditions, actions: [] },
    config: detector.config,
  };
}

/** 现有监控器与期望是否一致（只比本脚本管的字段）。 */
export function detectorMatches(existing, detector) {
  const query = existing.dataSources?.[0]?.queryObj?.snubaQuery;
  const conditions = (existing.conditionGroup?.conditions ?? []).map((condition) => ({
    type: condition.type,
    comparison: condition.comparison,
    conditionResult: condition.conditionResult,
  }));
  const ds = detector.dataSource;
  return (
    query?.aggregate === ds.aggregate &&
    query?.dataset === ds.dataset &&
    (query?.query ?? "") === ds.query &&
    query?.timeWindow === ds.timeWindow &&
    (query?.environment ?? null) === ds.environment &&
    JSON.stringify(conditions) === JSON.stringify(detector.conditions) &&
    existing.config?.detectionType === detector.config.detectionType &&
    (existing.config?.comparisonDelta ?? null) === (detector.config.comparisonDelta ?? null)
  );
}

/** 增 / 改 / 删计划：只看 `[slo] ` 前缀的监控器。 */
export function planChanges(existing, detectors, projectIds) {
  const managed = existing.filter((item) => item.name?.startsWith(MANAGED_PREFIX));
  const byName = new Map(managed.map((item) => [item.name, item]));
  const changes = [];
  for (const detector of detectors) {
    const current = byName.get(detector.name);
    if (current === undefined) changes.push({ op: "create", detector });
    else if (String(current.projectId) !== String(projectIds.get(detector.project)))
      changes.push({ op: "recreate", detector, id: current.id });
    else if (!detectorMatches(current, detector))
      changes.push({ op: "update", detector, id: current.id });
    else changes.push({ op: "noop", detector, id: current.id });
  }
  const wanted = new Set(detectors.map((detector) => detector.name));
  for (const item of managed)
    if (!wanted.has(item.name)) changes.push({ op: "delete", id: item.id, name: item.name });
  return changes;
}

function notifyActions(appId) {
  return [
    {
      type: "email",
      integrationId: null,
      data: { fallthroughType: "ActiveMembers" },
      config: { targetType: "issue_owners", targetIdentifier: null },
    },
    ...(appId
      ? [
          {
            type: "sentry_app",
            integrationId: null,
            data: {},
            config: {
              targetType: "sentry_app",
              targetIdentifier: String(appId),
            },
          },
        ]
      : []),
  ];
}

function workflowBody(detectorIds, appId) {
  return {
    name: WORKFLOW_NAME,
    enabled: true,
    // 同一告警 30 分钟内不重复通知。
    config: { frequency: 30 },
    environment: null,
    triggers: { logicType: "any-short", conditions: [], actions: [] },
    actionFilters: [{ logicType: "any-short", conditions: [], actions: notifyActions(appId) }],
    detectorIds: detectorIds.map(String),
  };
}

/**
 * 「新 issue」告警：mainnet 上任一项目出现新 issue（`first_seen_event`）即通知，同一 issue 60 分钟内不重复。
 * 挂在每个项目自带的 issue stream 监控器上（不占 metric 监控器名额）。免费档没有异常检测，「激增」不另做阈值。
 */
function newIssueWorkflowBody(issueStreamIds, appId) {
  return {
    name: NEW_ISSUE_WORKFLOW_NAME,
    enabled: true,
    config: { frequency: 60 },
    environment: "mainnet",
    triggers: {
      logicType: "any-short",
      conditions: [{ type: "first_seen_event", comparison: true, conditionResult: true }],
      actions: [],
    },
    actionFilters: [{ logicType: "any-short", conditions: [], actions: notifyActions(appId) }],
    detectorIds: issueStreamIds.map(String),
  };
}

// ── 真同步 ──────────────────────────────────────────────────────────────────

function readToken() {
  if (process.env.SENTRY_AUTH_TOKEN) return process.env.SENTRY_AUTH_TOKEN;
  const file = join(homedir(), ".sigla/sentry/auth-token");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : undefined;
}

function client(token) {
  async function call(method, path, body) {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok)
      throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 400)}`);
    return { data: text ? JSON.parse(text) : null, link: response.headers.get("link") ?? "" };
  }
  async function list(path) {
    const items = [];
    let cursor = "";
    for (;;) {
      const sep = path.includes("?") ? "&" : "?";
      const { data, link } = await call(
        "GET",
        `${path}${sep}per_page=100${cursor ? `&cursor=${cursor}` : ""}`,
      );
      items.push(...data);
      const next = /<[^>]*[?&]cursor=([^&>]+)[^>]*>; rel="next"; results="true"/.exec(link);
      if (!next) return items;
      cursor = next[1];
    }
  }
  return { call, list };
}

function parseOverrides(argv) {
  const overrides = new Map();
  argv.forEach((arg, index) => {
    if (arg !== "--env-override") return;
    const value = argv[index + 1] ?? "";
    const cut = value.lastIndexOf("=");
    if (cut <= 0) throw new Error(`--env-override 要 '<规则名>=<environment>'，收到：${value}`);
    overrides.set(value.slice(0, cut), value.slice(cut + 1));
  });
  return overrides;
}

async function run(argv) {
  const dryRun = argv.includes("--dry-run");
  const overrides = parseOverrides(argv);
  const detectors = desiredDetectors(overrides);
  for (const name of overrides.keys()) {
    if (!detectors.some((detector) => detector.name === name))
      throw new Error(`--env-override：没有叫「${name}」的规则`);
  }
  console.log("| 规则 | 项目 | 聚合 | 查询 | 窗口 | 阈值 | environment |");
  console.log("|---|---|---|---|---|---|---|");
  for (const detector of detectors) console.log(renderRow(detector));

  const token = readToken();
  if (!token) {
    if (dryRun) {
      console.log("\n（无 SENTRY_AUTH_TOKEN：只打印期望规则，不比对 Sentry 现状）");
      return;
    }
    throw new Error("缺 SENTRY_AUTH_TOKEN（或 ~/.sigla/sentry/auth-token）");
  }
  const org = process.env.SENTRY_ORG || "sigla";
  const api = client(token);
  const projects = await api.list(`/organizations/${org}/projects/`);
  const projectIds = new Map(projects.map((project) => [project.slug, project.id]));
  for (const detector of detectors) {
    if (!projectIds.has(detector.project)) throw new Error(`Sentry 里没有项目 ${detector.project}`);
  }
  const existing = await api.list(`/organizations/${org}/detectors/`);
  const changes = planChanges(existing, detectors, projectIds);
  const workflows = await api.list(`/organizations/${org}/workflows/`);
  const workflow = workflows.find((item) => item.name === WORKFLOW_NAME);
  const newIssueWorkflow = workflows.find((item) => item.name === NEW_ISSUE_WORKFLOW_NAME);
  const issueStreams = existing.filter(
    (item) => item.type === "issue_stream" && item.projectId !== null,
  );

  console.log("\n计划：");
  for (const change of changes) {
    if (change.op !== "noop")
      console.log(`  ${change.op.padEnd(8)} ${change.detector?.name ?? change.name}`);
  }
  const noops = changes.filter((change) => change.op === "noop").length;
  console.log(`  （${noops} 条不变）`);
  console.log(
    `  ${workflow ? "update  " : "create  "} ${WORKFLOW_NAME}（连接全部 ${detectors.length} 条监控器）`,
  );
  console.log(
    `  ${newIssueWorkflow ? "update  " : "create  "} ${NEW_ISSUE_WORKFLOW_NAME}（${issueStreams.length} 个项目的 issue stream，environment mainnet）`,
  );
  if (dryRun) return;

  const ids = [];
  // 先删后建：名额（METRIC_MONITOR_QUOTA）按现存条数算。
  for (const change of changes) {
    if (change.op === "delete")
      await api.call("DELETE", `/organizations/${org}/detectors/${change.id}/`);
  }
  for (const change of changes) {
    if (change.op === "delete") continue;
    if (change.op === "recreate")
      await api.call("DELETE", `/organizations/${org}/detectors/${change.id}/`);
    if (change.op === "create" || change.op === "recreate") {
      const { data } = await api.call(
        "POST",
        `/organizations/${org}/projects/${change.detector.project}/detectors/`,
        detectorBody(change.detector),
      );
      ids.push(data.id);
    } else if (change.op === "update") {
      await api.call(
        "PUT",
        `/organizations/${org}/detectors/${change.id}/`,
        detectorBody(change.detector),
      );
      ids.push(change.id);
    } else ids.push(change.id);
  }
  const body = workflowBody(ids, alertAppId());
  if (workflow) await api.call("PUT", `/organizations/${org}/workflows/${workflow.id}/`, body);
  else await api.call("POST", `/organizations/${org}/workflows/`, body);
  const newIssueBody = newIssueWorkflowBody(
    issueStreams.map((item) => item.id),
    alertAppId(),
  );
  if (newIssueWorkflow)
    await api.call("PUT", `/organizations/${org}/workflows/${newIssueWorkflow.id}/`, newIssueBody);
  else await api.call("POST", `/organizations/${org}/workflows/`, newIssueBody);
  console.log(
    `\n✓ 已同步 ${ids.length} 条监控器与告警「${WORKFLOW_NAME}」「${NEW_ISSUE_WORKFLOW_NAME}」`,
  );
}

// ── 红绿环 ──────────────────────────────────────────────────────────────────

function selfTest() {
  const failures = [];
  const expect = (label, ok) => {
    if (!ok) failures.push(label);
  };
  const detectors = desiredDetectors();
  const doc = readFileSync(SLO_DOC, "utf8");
  // 绿：slo.md 告警表与规则表逐行一致（这就是 dry-run 输出的快照）。
  const drift = diffAgainstDoc(doc, detectors);
  expect(`slo.md 与规则表一致：\n    ${drift.join("\n    ")}`, drift.length === 0);
  // 红：改一个阈值，必须被认出来。
  const tampered = doc.replace("| 失败率 > 5% |", "| 失败率 > 6% |");
  expect("改过的阈值能被认出", diffAgainstDoc(tampered, detectors).length > 0);
  const tamperedTarget = doc.replace("| ≥ 99.9% |", "| ≥ 99.0% |");
  expect("改过的 SLO 目标能被认出", diffAgainstDoc(tamperedTarget, detectors).length > 0);
  // 每条 SLO 每个项目两档、全部默认 mainnet、名字唯一。
  expect(
    "每条 SLO × 项目恰两档",
    SLOS.every((slo) =>
      slo.projects.every(
        (project) =>
          detectors.filter((d) => d.name.includes(` ${slo.span} · ${project} · `)).length === 2,
      ),
    ),
  );
  expect(
    "默认全指 mainnet",
    detectors.every((detector) => detector.dataSource.environment === "mainnet"),
  );
  expect(
    `metric 监控器不超免费档上限 ${METRIC_MONITOR_QUOTA}`,
    detectors.length <= METRIC_MONITOR_QUOTA,
  );
  expect(
    "规则名唯一",
    new Set(detectors.map((detector) => detector.name)).size === detectors.length,
  );
  // 覆盖只改那一条。
  const target = detectors[0].name;
  const overridden = desiredDetectors(new Map([[target, "testnet"]]));
  expect(
    "--env-override 只改目标那条",
    overridden
      .filter((d) => d.dataSource.environment === "testnet")
      .map((d) => d.name)
      .join() === target,
  );
  // 计划：缺的建、变的改、没管的不动、多余的删。
  const projectIds = new Map(SELF_TEST_PROJECTS.map((slug, index) => [slug, String(index + 1)]));
  const asExisting = (detector, id, patch = {}) => ({
    id,
    name: detector.name,
    projectId: projectIds.get(detector.project),
    dataSources: [{ queryObj: { snubaQuery: { ...detector.dataSource, ...patch } } }],
    conditionGroup: { conditions: detector.conditions },
    config: detector.config,
  });
  const plan = planChanges(
    [
      asExisting(detectors[0], "a"),
      asExisting(detectors[1], "b", { timeWindow: 60 }),
      { id: "c", name: `${MANAGED_PREFIX}旧规则`, projectId: "1" },
      { id: "d", name: "手点的规则", projectId: "1" },
    ],
    detectors,
    projectIds,
  );
  const opOf = (id) => plan.find((change) => change.id === id)?.op;
  expect("一致的 noop", opOf("a") === "noop");
  expect("窗口变了 update", opOf("b") === "update");
  expect("不在表里的托管规则 delete", opOf("c") === "delete");
  expect("非托管规则不碰", opOf("d") === undefined);
  expect(
    "其余 create",
    plan.filter((change) => change.op === "create").length === detectors.length - 2,
  );

  if (failures.length > 0) {
    console.error(
      `✗ sentry-alerts --self-test：${failures.length} 条不符\n  - ${failures.join("\n  - ")}`,
    );
    process.exit(1);
  }
  console.log("✓ sentry-alerts --self-test：全符");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) selfTest();
  else
    run(process.argv.slice(2)).catch((error) => {
      console.error(`✗ ${error.message}`);
      process.exit(1);
    });
}
