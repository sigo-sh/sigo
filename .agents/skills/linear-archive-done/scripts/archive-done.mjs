#!/usr/bin/env node
// 归档 Linear 中已 Done 的 issue。默认 dry-run，--apply 才真归档。
// flag 清单的单一来源是 `--help`（SKILL.md 只写语义，不复述 flag）。
// 规则：不看完成时间；子票须父票已 Done。仍跳过 ready-for-human、阻塞未完成票、未合并 PR。
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};

if (flag("help") || flag("h")) {
  console.log(`归档 Linear 里已 Done 的 issue（默认 dry-run，不改动）。

用法：node archive-done.mjs [选项]

  --team KEY       Linear team key（默认 SIGLA）
  --limit N        上限：按票号升序取前 N 张可归档票（ID 小的先）
  --relax-parent   放宽「父票未 Done」这条：父票还开着的子票也纳入。
                   代价是那个 Epic 在 Linear 里失去进度证据，需大佬显式同意
  --only A,B       只处理这些票号。大佬确认的是清单，apply 就钉这份清单，
                   不在 apply 时按规则重算（中间有 PR 合并 / 状态变化会换掉集合）
  --apply          真归档（不加只出预览）
  -h, --help       本说明`);
  process.exit(0);
}

const die = (msg) => {
  process.stderr.write(`❌ ${msg}\n`);
  process.exit(1);
};

const TEAM = opt("team", "SIGLA");
const LIMIT = Number(opt("limit", 0)) || 0;
const IGNORE_PARENT = flag("relax-parent");
const ONLY = opt("only", "")
  .split(",")
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);
const APPLY = flag("apply");

const gql = (query, vars = {}) => {
  const a = ["api", query];
  for (const [k, v] of Object.entries(vars)) a.push("--variable", `${k}=${v}`);
  const out = JSON.parse(execFileSync("linear", a, { encoding: "utf8", maxBuffer: 64 << 20 }));
  if (out.errors) throw new Error(JSON.stringify(out.errors));
  return out.data;
};

// team key 解析不到时，下面的 filter 会静默返回空集、被报成「可归档 0」——一个假全清。
// 改名 / 手误 / 切错 workspace 都会走到这里，所以空集一律炸，并列出真正可用的 key。
const teamNodes = gql(`query($t:String!){ teams(filter:{key:{eq:$t}}){ nodes{ key } } }`, {
  t: TEAM,
}).teams.nodes;
if (teamNodes.length === 0) {
  const keys = gql(`query{ teams(first:50){ nodes{ key } } }`).teams.nodes.map((n) => n.key);
  die(
    `team "${TEAM}" 不存在（改名 / 手误 / 切错 workspace？）。当前可用：${keys.join(", ") || "（无）"}`,
  );
}

const Q = `query($after:String,$team:String!){ issues(first:100, after:$after, filter:{
  team:{key:{eq:$team}}, state:{type:{eq:"completed"}}}){
  nodes{ id identifier title completedAt
    parent{ identifier title state{ type name } }
    children(first:100){ nodes{ identifier state{ type } } }
    relations(first:100){ nodes{ type relatedIssue{ identifier state{ type } } } }
    labels{ nodes{ name } }
    attachments{ nodes{ url sourceType } } }
  pageInfo{ hasNextPage endCursor } } }`;

const all = [];
let after;
for (;;) {
  const d = gql(Q, after ? { after, team: TEAM } : { team: TEAM }).issues;
  all.push(...d.nodes);
  if (!d.pageInfo.hasNextPage) break;
  after = d.pageInfo.endCursor;
}

const skip = new Map(); // identifier -> 命中的全部原因 [{ kind, detail }]
const mark = (i, kind, detail) =>
  (skip.get(i.identifier) ?? skip.set(i.identifier, []).get(i.identifier)).push({ kind, detail });
const prState = new Map();
const prOpen = (url) => {
  if (!prState.has(url)) {
    try {
      const s = execFileSync("gh", ["pr", "view", url, "--json", "state", "-q", ".state"], {
        encoding: "utf8",
      }).trim();
      prState.set(url, s);
    } catch {
      prState.set(url, "UNKNOWN");
    }
  }
  return prState.get(url) !== "MERGED" && prState.get(url) !== "CLOSED";
};

// 每条护栏都查，命中几条记几条——只记首条会让后面护栏的计数失真
for (const i of all) {
  if (!IGNORE_PARENT && i.parent && i.parent.state.type !== "completed")
    mark(i, "父票未 Done", i.parent.identifier);
  if (i.labels.nodes.some((l) => l.name === "ready-for-human")) mark(i, "带 ready-for-human");
  for (const r of i.relations.nodes)
    if (r.type === "blocks" && !["completed", "canceled"].includes(r.relatedIssue.state.type))
      mark(i, "阻塞着未完成票", r.relatedIssue.identifier);
  for (const a of i.attachments.nodes)
    if (/github\.com\/.+\/pull\/\d+/.test(a.url) && prOpen(a.url)) mark(i, "PR 未合并", a.url);
}

const num = (i) => Number(i.identifier.split("-")[1]) || 0;
all.sort((x, y) => num(x) - num(y)); // ID 小的先，归档顺序稳定

const cand = new Set(all.filter((i) => !skip.has(i.identifier)).map((i) => i.identifier));
const candidates = all.filter((i) => cand.has(i.identifier));
const skipped = all.filter((i) => !cand.has(i.identifier));
// --only：apply 钉死大佬确认过的那批——确认的是清单，执行的就得是清单。
// 护栏仍逐张重查：确认后被（un-Done / 新 PR / 新 label）打回的票列出来，不静默带走。
const onlySet = new Set(ONLY);
const selected = onlySet.size ? candidates.filter((i) => onlySet.has(i.identifier)) : candidates;
const todo = LIMIT ? selected.slice(0, LIMIT) : selected;
const deferred = onlySet.size ? [] : candidates.slice(todo.length);
const dropped = ONLY.filter((id) => !todo.some((i) => i.identifier === id));
const line = (i, why) => `  ${i.identifier}  ${i.title.slice(0, 50)}${why ? `  ← ${why}` : ""}`;
const reasons = (i) =>
  skip
    .get(i.identifier)
    .map((r) => (r.detail ? `${r.kind} ${r.detail}` : r.kind))
    .join("；");

console.log(
  `team=${TEAM} Done 共 ${all.length}，可归档 ${candidates.length}，跳过 ${skipped.length}（不看时间，父票 Done 即可）\n`,
);
console.log(
  `## 将归档 (${todo.length}${deferred.length ? `，另有 ${deferred.length} 张可归档未本次处理` : ""})，按票号升序${IGNORE_PARENT ? "（已放宽：父票未 Done 也纳入）" : ""}`,
);
todo.forEach((i) =>
  console.log(
    line(
      i,
      IGNORE_PARENT && i.parent && i.parent.state.type !== "completed"
        ? `父票 ${i.parent.identifier} [${i.parent.state.name}]`
        : "",
    ),
  ),
);

const groups = new Map(); // kind -> issues
for (const i of skipped)
  for (const kind of new Set(skip.get(i.identifier).map((r) => r.kind)))
    (groups.get(kind) ?? groups.set(kind, []).get(kind)).push(i);
console.log(`\n## 跳过 (${skipped.length})，一张票命中几条就计入几组`);
for (const [kind, v] of groups) {
  console.log(` [${kind}] ×${v.length}`);
  if (kind === "父票未 Done") {
    // 按父票聚合：多半是子票做完、Epic 没收口，关掉它就放出一批
    const byParent = new Map();
    for (const i of v)
      (
        byParent.get(i.parent.identifier) ??
        byParent.set(i.parent.identifier, []).get(i.parent.identifier)
      ).push(i);
    [...byParent.values()]
      .sort((x, y) => y.length - x.length)
      .forEach((kids) => {
        const p = kids[0].parent;
        console.log(
          `  ${p.identifier}  [${p.state.name}] ${p.title.slice(0, 40)}  挡着 ${kids.length} 张`,
        );
      });
  } else if (v.length <= 15) v.forEach((i) => console.log(line(i, reasons(i))));
}

if (dropped.length) {
  console.log(`\n## --only 请求但本次不归档 (${dropped.length})`);
  for (const id of dropped) {
    const hit = skip.get(id);
    const why = hit
      ? hit.map((r) => (r.detail ? `${r.kind} ${r.detail}` : r.kind)).join("；")
      : "不在 Done 列表（已归档 / 未完成 / 票号写错？）";
    console.log(`  ${id}  ← ${why}`);
  }
}

if (!APPLY) {
  console.log("\n(dry-run，未改动。确认后用 --only <票号,...> --apply 钉死这份清单)");
  process.exit(dropped.length ? 1 : 0);
}
let ok = 0;
const fail = [];
for (const i of todo) {
  try {
    const r = gql(`mutation($id:String!){ issueArchive(id:$id){ success } }`, { id: i.id });
    r.issueArchive.success ? ok++ : fail.push(i.identifier);
  } catch (e) {
    fail.push(`${i.identifier} (${e.message.slice(0, 80)})`);
  }
}
console.log(`\n已归档 ${ok}，失败 ${fail.length}${fail.length ? "：" + fail.join(", ") : ""}`);
if (dropped.length) process.exit(1);
