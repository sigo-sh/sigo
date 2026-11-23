// tracker 适配层：流水线脚本里唯一调用 tracker CLI 的地方。按票号前缀选实现（trackerFor）：
// `SIG-<n>` → Multica（ADR-0309），`SIGLA-<n>` → Linear（在途三条流水线收尾前保留，删除归 SIG-15）。
// 其余脚本只吃这里吐出的规整形状，不认识任何 tracker 的原始字段：
//
//   trackerFor(<ID>)      → { name, fetchParent, fetchIssue }
//   fetchParent(<PARENT>) → { title, children: Child[] }
//     Child = { id, title, stage, statusCategory, stateName, labels, blockers }
//   fetchIssue(<ID>)      → { id, title, description, stateName, statusCategory, comments: [{ body, createdAt }] }
//
// statusCategory 取 Multica 的状态分类词表：backlog / todo / in_progress / in_review / blocked / done / cancelled，
// 判不出来记 unknown。开 / 关只看分类，不看状态名（各 tracker 状态名可改）。
// 依赖：Multica 没有阻塞边，用子票 stage 表达（blockers 恒空）；Linear 没有 stage（恒 null），走 blockers（blocked-by 边）。
import { execFileSync } from "node:child_process";

import {
  collectPages,
  listProjectIssues,
  multicaJson,
  trackerOf,
} from "../../../../scripts/multica-cli.mjs";

export { collectPages };

const CATEGORIES = new Set([
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
  "cancelled",
]);

// ---------------------------------------------------------------- Linear

const LINEAR_CATEGORY = {
  triage: "backlog",
  backlog: "backlog",
  unstarted: "todo",
  started: "in_progress",
  completed: "done",
  canceled: "cancelled",
};

/** Linear 的 state → 规整分类。`issue view --json` 的 state 不带 type，只能退回按状态名认 Done。 */
function linearCategory(state) {
  if (state?.type) return LINEAR_CATEGORY[state.type] ?? "unknown";
  return /^(done|completed)$/i.test(state?.name ?? "") ? "done" : "unknown";
}

export function normalizeLinearParent(raw) {
  const data = raw.data.issue;
  return {
    title: data.title,
    children: data.children.nodes.map((node) => ({
      id: node.identifier,
      title: node.title,
      stage: null,
      statusCategory: linearCategory(node.state),
      stateName: node.state.name,
      labels: node.labels.nodes.map((label) => label.name),
      blockers: node.inverseRelations.nodes
        .filter((relation) => relation.type === "blocks")
        .map((relation) => relation.issue.identifier),
    })),
  };
}

export function normalizeLinearIssue(raw) {
  return {
    id: raw.identifier,
    title: raw.title,
    description: raw.description ?? "",
    stateName: raw.state?.name ?? "?",
    statusCategory: linearCategory(raw.state),
    comments: (raw.comments?.nodes ?? []).map((comment) => ({
      body: comment.body,
      createdAt: comment.createdAt,
    })),
  };
}

const linearCli = (args) => JSON.parse(execFileSync("linear", args, { encoding: "utf8" }).trim());

const linear = {
  name: "Linear",
  fetchParent(parent) {
    const query = `{ issue(id:"${parent}"){ title children(first:150){ nodes{ identifier title
      state{ name type } labels{ nodes{ name } }
      inverseRelations(first:50){ nodes{ type issue{ identifier state{ type } } } } } } } }`;
    return normalizeLinearParent(linearCli(["api", query]));
  },
  fetchIssue(id) {
    return normalizeLinearIssue(linearCli(["issue", "view", id, "--json"]));
  },
};

// ---------------------------------------------------------------- Multica

/** 系统状态的 status_name 是空串，退回状态 key。 */
function multicaChild(issue) {
  return {
    id: issue.identifier,
    title: issue.title,
    stage: issue.stage ?? null,
    statusCategory: CATEGORIES.has(issue.status_category) ? issue.status_category : "unknown",
    stateName: issue.status_name || issue.status,
    labels: (issue.labels ?? []).map((label) => label.name),
    blockers: [],
  };
}

/** `issue get <PARENT>` + `issue children <PARENT>`（两者都是 `--output json`）→ 规整父票。 */
export function normalizeMulticaParent(parentRaw, childrenRaw) {
  const issues = [...childrenRaw.stages.flatMap((stage) => stage.issues), ...childrenRaw.unstaged];
  // children 没有分页参数；万一服务端截断，宁可报错也不能静默少排几张票
  if (typeof childrenRaw.total === "number" && childrenRaw.total !== issues.length)
    throw new Error(
      `${parentRaw.identifier} 的 children 只返回 ${issues.length} 张，total 是 ${childrenRaw.total}`,
    );
  return { title: parentRaw.title, children: issues.map(multicaChild) };
}

/** `issue get <ID>` + `issue comment list <ID> --full`（都是 `--output json`）→ 规整单票。 */
export function normalizeMulticaIssue(raw, comments) {
  const child = multicaChild(raw);
  return {
    id: child.id,
    title: child.title,
    description: raw.description ?? "",
    stateName: child.stateName,
    statusCategory: child.statusCategory,
    comments: comments.map((comment) => ({
      body: comment.content,
      createdAt: comment.created_at,
    })),
  };
}

// 只用 get / children / list / comment list 这类读命令；单票结果一律走 `issue get`
// （`issue create --output json` 可能吐非法 JSON，见 docs/agents/issue-tracker.md）。
// cli 可注入：测试喂假 CLI，生产用共用封装 multicaJson。
export function createMulticaTracker(cli = multicaJson) {
  return {
    name: "Multica",
    fetchParent(parent) {
      const parentRaw = cli(["issue", "get", parent]);
      let childrenRaw = cli(["issue", "children", parent]);
      const returned =
        childrenRaw.stages.reduce((sum, stage) => sum + stage.issues.length, 0) +
        childrenRaw.unstaged.length;
      if (returned !== childrenRaw.total) {
        // children 被截断：退回项目内全量翻页（含已关闭票），按 parent_issue_id 过滤（每张票自带 stage）。
        // total 保留 children 声称的数，截断闸照旧比对它——翻页仍不全就报错。
        const listed = listProjectIssues(cli).filter(
          (issue) => issue.parent_issue_id === parentRaw.id,
        );
        childrenRaw = { stages: [], unstaged: listed, total: childrenRaw.total };
      }
      return normalizeMulticaParent(parentRaw, childrenRaw);
    },
    fetchIssue(id) {
      // --full：不折叠已解决的讨论串，证据评论在哪条线程里都能找到
      return normalizeMulticaIssue(
        cli(["issue", "get", id]),
        cli(["issue", "comment", "list", id, "--full"]),
      );
    },
  };
}

const multica = createMulticaTracker();

/** 按票号前缀选 tracker 实现。 */
export function trackerFor(id) {
  const kind = trackerOf(id);
  if (kind === "multica") return multica;
  if (kind === "linear") return linear;
  throw new Error(`认不出 ${id} 的 tracker：只认 SIG-<n>（Multica）与 SIGLA-<n>（Linear）`);
}
