#!/usr/bin/env node
// 切换日（ADR-0309 D10 P1）：把 Linear 开放票（triage / backlog / unstarted / started）重建到 Multica 项目 Sigla。
// 默认 dry-run：只读两边、打印映射，不写任何一边；--apply 才写（SIG-14 由人执行）。
// 用法：node scripts/linear-to-multica.mjs [--team SIGLA] [--apply]
// 映射规则在 linear-to-multica-plan.mjs（测试：pnpm tracker:linear-to-multica:fixtures）。
// 幂等（重跑安全）：正文「Linear 来源」节建票时就带原票号，metadata `linear_id` 建后再补；两者任一命中即算已迁，
// 不重建，只对账——缺的 metadata 回填、缺的标签补上、没发过的阻塞 / Triage Notes 评论补发。
// Linear 原票已有 `→ SIG-<n>` 评论的不重复留。
import { execFileSync } from "node:child_process";

import {
  indexMigrated,
  linearIdOf,
  missingLabelIds,
  pendingComments,
  planMigration,
} from "./linear-to-multica-plan.mjs";
import {
  listProjectIssues,
  multicaJson,
  multicaRun,
  SIGLA_PROJECT_ID as PROJECT,
} from "./multica-cli.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};
const TEAM = opt("team", "SIGLA");
const APPLY = args.includes("--apply");
// 在途流水线留在 Linear 跑完（ADR-0309 D10 P1）
const IN_FLIGHT = ["SIGLA-2438", "SIGLA-2479", "SIGLA-2499"];
const METADATA_KEY = "linear_id";
const say = (text = "") => process.stdout.write(`${text}\n`);

const gql = (query, vars = {}) => {
  const a = ["api", query];
  for (const [k, v] of Object.entries(vars)) a.push("--variable", `${k}=${v}`);
  const out = JSON.parse(execFileSync("linear", a, { encoding: "utf8", maxBuffer: 256 << 20 }));
  if (out.errors) throw new Error(JSON.stringify(out.errors));
  return out.data;
};
const multica = (...argv) => multicaRun(argv);

// —— 读 Linear 开放票（祖先链取 4 层，够认出关闭中间层后的在途子孙）——
const Q = `query($after:String,$team:String!){ issues(first:50, after:$after, filter:{
  team:{key:{eq:$team}}, state:{type:{in:["triage","backlog","unstarted","started"]}}}){
  nodes{ id identifier title description url priority state{ name type }
    assignee{ email name } creator{ email name } labels{ nodes{ name } }
    parent{ identifier state{ type } parent{ identifier parent{ identifier parent{ identifier } } } }
    relations(first:20){ nodes{ type relatedIssue{ identifier state{ type } } } }
    comments(first:30){ nodes{ body createdAt user{ name } } } }
  pageInfo{ hasNextPage endCursor } } }`;

const issues = [];
for (let after; ;) {
  const d = gql(Q, after ? { after, team: TEAM } : { team: TEAM }).issues;
  issues.push(...d.nodes);
  if (!d.pageInfo.hasNextPage) break;
  after = d.pageInfo.endCursor;
}

// —— 读 Multica：成员（按邮箱配负责人）、自己（默认负责人）、项目内已迁票（去重）——
const members = multicaJson(["workspace", "member", "list"]);
const memberIdByEmail = new Map(members.map((m) => [m.email, m.user_id]));
const me = multicaJson(["user", "profile", "get"]);

const MIGRATED_FIELDS = ["--fields", "identifier,metadata,description,labels"];
// linear_id -> { identifier, hasMetadata, labels }
const existing = indexMigrated(listProjectIssues(multicaJson, MIGRATED_FIELDS));

const { entries, excluded } = planMigration(issues, {
  excludeRoots: IN_FLIGHT,
  memberIdByEmail,
  defaultAssigneeId: me.id,
});
const nameById = new Map(members.map((m) => [m.user_id, m.name]));

// —— 打印映射 ——
const count = (key) =>
  Object.entries(entries.reduce((acc, e) => ({ ...acc, [e[key]]: (acc[e[key]] ?? 0) + 1 }), {}))
    .map(([k, v]) => `${k}×${v}`)
    .join(" ");
say(
  `team=${TEAM} Linear 开放票 ${issues.length}：迁移 ${entries.length}，排除在途 ${excluded.length}，Multica 已存在 ${entries.filter((e) => existing.has(e.linearId)).length}`,
);
say(`目标状态：${count("status")}\n`);

say(`## 迁移映射 (${entries.length})，父票在前`);
say("原票号 → 目标状态 | 标签 | 父 | stage | 优先级 | 负责人 | 标题");
for (const e of entries) {
  const cols = [
    `${e.linearId} → ${e.status}${existing.has(e.linearId) ? `（已存在 ${existing.get(e.linearId).identifier}，只对账）` : ""}`,
    e.labels.join(",") || "-",
    e.parent ?? "-",
    e.stage ?? "-",
    e.priority,
    `${nameById.get(e.assigneeId) ?? e.assigneeId}${e.needsInfo ? "（needs-info→提出者）" : ""}`,
    e.title.slice(0, 50),
  ];
  say(`  ${cols.join(" | ")}`);
  if (e.externalBlockers.length)
    say(`      Blocked by（跨父票）：${e.externalBlockers.join(", ")}`);
  for (const n of e.notes) say(`      备注：${n}`);
  for (const c of e.comments) say(`      评论：${c.split("\n", 1)[0]}`);
  if (e.linearPointer) say(`      Linear 已有指针 → ${e.linearPointer}`);
}

say(`\n## 排除：在途流水线 (${excluded.length})`);
for (const root of IN_FLIGHT) {
  const v = excluded.filter((x) => x.root === root);
  say(` [${root}] ×${v.length}：${v.map((x) => x.linearId).join(", ") || "-"}`);
}

if (!APPLY) {
  say("\n(dry-run，两边均未写入。切换日由人加 --apply，见 SIG-14)");
  process.exit(0);
}

// —— 写入 ——
// 第一遍：父票先建，逐票 create（正文自带标记）→ 认回票号 → metadata → 标签；已迁票只对账
// 第二遍：补发阻塞 / Triage Notes 评论（按标题去重）与 Linear 指针
const created = new Map([...existing].map(([id, x]) => [id, x.identifier]));
const fail = [];
let made = 0;
let reconciled = 0;
let comments = 0;
let pointers = 0;

/** create 之后认回票号：按正文标记在最新建的票里找（不解析 create 的输出，它可能是非法 JSON），再 `issue get` 核对。 */
function findCreated(linearId) {
  const recent = multicaJson([
    "issue",
    "list",
    "--project",
    PROJECT,
    "--sort",
    "created_at",
    "--direction",
    "desc",
    "--limit",
    "20",
    ...MIGRATED_FIELDS,
  ]).issues;
  const pool = recent.some((i) => linearIdOf(i.description) === linearId)
    ? recent
    : listProjectIssues(multicaJson, MIGRATED_FIELDS);
  const hits = pool.filter((i) => linearIdOf(i.description) === linearId);
  if (hits.length !== 1)
    throw new Error(`建票后按正文标记找到 ${hits.length} 张 ${linearId}，停下由人核对`);
  const got = multicaJson(["issue", "get", hits[0].identifier]);
  if (linearIdOf(got.description) !== linearId)
    throw new Error(`${hits[0].identifier} 的正文标记与 ${linearId} 不符`);
  return { identifier: got.identifier, hasMetadata: false, labels: [] };
}

for (const e of entries) {
  try {
    let known = existing.get(e.linearId);
    if (!known) {
      const argv = [
        "issue",
        "create",
        "--title",
        e.title,
        "--status",
        e.status,
        "--assignee-id",
        e.assigneeId,
        "--project",
        PROJECT,
        "--priority",
        e.priority,
        "--description-stdin",
      ];
      if (e.parent) argv.push("--parent", created.get(e.parent));
      if (e.stage) argv.push("--stage", String(e.stage));
      multicaRun(argv, { input: e.description });
      known = findCreated(e.linearId);
      made += 1;
    } else {
      reconciled += 1;
    }
    const sig = known.identifier;
    created.set(e.linearId, sig);
    if (!known.hasMetadata)
      multica(
        "issue",
        "metadata",
        "set",
        sig,
        "--key",
        METADATA_KEY,
        "--value",
        e.linearId,
        "--type",
        "string",
      );
    for (const id of missingLabelIds(e.labels, known.labels))
      multica("issue", "label", "add", sig, id);
  } catch (err) {
    fail.push(`${e.linearId} (${String(err.message).slice(0, 160)})`);
    // 父票失败则其子孙无父可挂，停在这里由人处理后重跑（幂等）
    if (entries.some((x) => x.parent === e.linearId)) break;
  }
}

for (const e of entries) {
  const sig = created.get(e.linearId);
  if (!sig) continue;
  try {
    if (e.comments.length) {
      const posted = multicaJson(["issue", "comment", "list", sig, "--full"]);
      for (const body of pendingComments(e.comments, posted)) {
        multicaRun(["issue", "comment", "add", sig, "--content-stdin"], { input: body });
        comments += 1;
      }
    }
    if (!e.linearPointer) {
      const r = gql(
        `mutation($issueId:String!,$body:String!){ commentCreate(input:{issueId:$issueId, body:$body}){ success } }`,
        { issueId: e.linearUuid, body: `→ ${sig}（已迁至 Multica，ADR-0309）` },
      );
      if (!r.commentCreate.success) throw new Error("Linear 指针评论失败");
      pointers += 1;
    }
  } catch (err) {
    fail.push(`${e.linearId} 评论 / 指针 (${String(err.message).slice(0, 160)})`);
  }
}
say(
  `\n新建 ${made}，对账 ${reconciled}，评论 ${comments}，Linear 指针 ${pointers}，失败 ${fail.length}${fail.length ? "：\n  " + fail.join("\n  ") : ""}`,
);
process.exit(fail.length ? 1 : 0);
