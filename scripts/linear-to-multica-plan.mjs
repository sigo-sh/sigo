// Linear 开放票 → Multica 的纯映射（无 IO）。规则出处：ADR-0309 D4（角色落点）/ D5（stage）/ D10 P1，
// 落点表见 docs/agents/triage-labels.md。IO 与写入在 linear-to-multica.mjs。

// 标签 UUID 表与 docs/agents/issue-tracker.md「状态与标签分两根轴」一致
export const LABEL_IDS = {
  Bug: "d23b74b9-7b1f-41f5-85de-81b5e5947eb6",
  enhancement: "73e1ec1f-3334-4bf5-ad81-2a5ff9fd717f",
  "ready-for-agent": "5ca49bc8-d5d8-4ca7-864e-761b87863d07",
  "ready-for-human": "0f551689-6a87-4107-9429-e0ae7e5f6fc4",
  "wayfinder:map": "77bb3961-210d-4098-bca5-982f27205789",
  "wayfinder:research": "d3c1f7d2-2780-4f6e-a1d2-dce0813d52da",
  "wayfinder:prototype": "177a9238-c8d6-4430-9a37-2310e2d32e16",
  "wayfinder:grilling": "234e9a33-26b6-4df8-bfb1-6d740ffc6512",
  "wayfinder:task": "077bfef1-c156-4729-86ab-568ca392b37a",
};

// Linear 标签名 → Multica 标签名；Feature / Improvement 合并成 enhancement（D4）
const LABEL_MAP = {
  Bug: "Bug",
  Feature: "enhancement",
  Improvement: "enhancement",
  ...Object.fromEntries(
    Object.keys(LABEL_IDS)
      .filter((name) => name !== "Bug" && name !== "enhancement")
      .map((name) => [name, name]),
  ),
};
// 会离开的角色落在状态上，不留标签（D4）
const STATUS_ROLE_LABELS = new Set(["needs-triage", "needs-info"]);

const OPEN_TYPES = new Set(["triage", "backlog", "unstarted", "started"]);
const PRIORITY = ["none", "urgent", "high", "medium", "low"];
const COMMENT_EXCERPT = 280;

function mapStatus(state) {
  if (state.type === "triage") return "unstarted_2";
  if (state.type === "backlog") return "backlog";
  if (state.type === "unstarted") return "todo";
  // started 族按 Linear 列名分：审核中 / 验证中 / 其余进行中
  if (state.name === "In Review") return "in_review";
  if (state.name === "Testing") return "started_2";
  return "in_progress";
}

const isOpenType = (type) => OPEN_TYPES.has(type);

// 祖先链（parent → parent.parent …），Linear 节点按查询深度最多给到几层
function ancestors(issue) {
  const chain = [];
  for (let p = issue.parent; p; p = p.parent) chain.push(p.identifier);
  return chain;
}

const POINTER = /→\s*(SIG-\d+)\b/;

// 「Linear 来源」节是迁移幂等的正文标记：建票那一刻就写进正文，不依赖建后再补的 metadata
const SOURCE_HEADING = "## Linear 来源";
const SOURCE_LINE = /^- 原票：([A-Z]+-\d+)（/m;
export const BLOCKED_HEADING = "## 跨父票阻塞";
export const TRIAGE_NOTES_HEADING = "## Triage Notes";

/** 从 Multica 正文认回原 Linear 票号：只看最后一个「Linear 来源」节（原正文里自带的同名节不算）。 */
export function linearIdOf(description) {
  const text = description ?? "";
  const at = text.lastIndexOf(SOURCE_HEADING);
  if (at === -1) return null;
  const section = text.slice(at + SOURCE_HEADING.length).split(/\n## /, 1)[0];
  return section.match(SOURCE_LINE)?.[1] ?? null;
}

/**
 * 项目内已迁票索引：metadata `linear_id` 或正文标记任一命中即算已迁（建票成功但 metadata 没写上也认得出）。
 * @returns Map<linearId, { identifier, hasMetadata, labels: 标签名[] }>
 */
export function indexMigrated(issues) {
  const index = new Map();
  for (const i of issues) {
    const fromMetadata = i.metadata?.linear_id ?? null;
    const linearId = fromMetadata ?? linearIdOf(i.description);
    if (!linearId) continue;
    index.set(linearId, {
      identifier: i.identifier,
      hasMetadata: Boolean(fromMetadata),
      labels: (i.labels ?? []).map((l) => l.name),
    });
  }
  return index;
}

/** 重跑对账：目标标签里 Multica 票上还没有的，返回其 UUID。 */
export function missingLabelIds(wanted, present) {
  return wanted.filter((name) => !present.includes(name)).map((name) => LABEL_IDS[name]);
}

/** 重跑对账：首行（标题）已在票上出现过的评论不再发。 */
export function pendingComments(planned, existing) {
  const firstLine = (text) => (text ?? "").split("\n", 1)[0].trim();
  const posted = new Set(existing.map((c) => firstLine(c.content)));
  return planned.filter((body) => !posted.has(firstLine(body)));
}

function excerpt(text) {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > COMMENT_EXCERPT ? `${flat.slice(0, COMMENT_EXCERPT)}…` : flat;
}

function buildDescription(issue, { status, rawLabels, originalParent, externalBlockers, notes }) {
  const comments = issue.comments?.nodes ?? [];
  const lines = [
    (issue.description ?? "").trimEnd(),
    "",
    "---",
    "",
    SOURCE_HEADING,
    "",
    `- 原票：${issue.identifier}（${issue.url}）`,
    `- 原状态：${issue.state.name} → ${status}`,
    `- 原标签：${rawLabels.length ? rawLabels.join(", ") : "无"}`,
  ];
  if (originalParent) lines.push(`- 原父票：${originalParent}`);
  if (externalBlockers.length) lines.push(`- Blocked by（跨父票）：${externalBlockers.join(", ")}`);
  for (const note of notes) lines.push(`- 备注：${note}`);
  if (comments.length) {
    lines.push("", `## Linear 评论摘要（${comments.length}）`, "");
    for (const c of comments)
      lines.push(`- ${c.createdAt.slice(0, 10)} ${c.user?.name ?? "?"}: ${excerpt(c.body)}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * @param issues Linear GraphQL 节点（开放票；非开放的会被忽略）
 * @param options.excludeRoots 在途流水线父票号，连同任意深度子孙排除
 * @param options.memberIdByEmail Map<email, Multica member/user id>
 * @param options.defaultAssigneeId 找不到成员时的负责人
 */
export function planMigration(issues, { excludeRoots, memberIdByEmail, defaultAssigneeId }) {
  const roots = new Set(excludeRoots);
  const open = issues.filter((i) => isOpenType(i.state.type));

  const excluded = [];
  const kept = [];
  for (const i of open) {
    const root = [i.identifier, ...ancestors(i)].find((id) => roots.has(id));
    if (root) excluded.push({ linearId: i.identifier, title: i.title, root });
    else kept.push(i);
  }
  const keptIds = new Set(kept.map((i) => i.identifier));
  const byId = new Map(kept.map((i) => [i.identifier, i]));

  // 阻塞边：Linear relations 里 type=blocks 表示「本票挡住 relatedIssue」；只算开放票之间的
  const blockersOf = new Map();
  for (const i of kept)
    for (const r of i.relations?.nodes ?? [])
      if (r.type === "blocks" && keptIds.has(r.relatedIssue.identifier))
        (
          blockersOf.get(r.relatedIssue.identifier) ??
          blockersOf.set(r.relatedIssue.identifier, []).get(r.relatedIssue.identifier)
        ).push(i.identifier);

  const parentOf = (i) =>
    i.parent && keptIds.has(i.parent.identifier) ? i.parent.identifier : null;

  // stage = 同父兄弟阻塞边上的拓扑层（D5）；成环时降为 1 并记备注
  const stageMemo = new Map();
  const cycles = new Set();
  function stageOf(id, visiting = new Set()) {
    if (stageMemo.has(id)) return stageMemo.get(id);
    if (visiting.has(id)) {
      cycles.add(id);
      return 1;
    }
    visiting.add(id);
    const parent = parentOf(byId.get(id));
    const siblingBlockers = (blockersOf.get(id) ?? []).filter(
      (b) => parentOf(byId.get(b)) === parent,
    );
    const stage = 1 + Math.max(0, ...siblingBlockers.map((b) => stageOf(b, visiting)));
    visiting.delete(id);
    stageMemo.set(id, stage);
    return stage;
  }

  const entries = kept.map((i) => {
    const notes = [];
    const rawLabels = (i.labels?.nodes ?? []).map((l) => l.name);
    const parent = parentOf(i);
    const originalParent = i.parent && !parent ? `${i.parent.identifier}（未迁移，不挂父）` : null;
    if (originalParent) notes.push(`原父票 ${i.parent.identifier} 不在迁移集合，不挂父`);

    let status = mapStatus(i.state);
    const roleLabels = rawLabels.filter((n) => STATUS_ROLE_LABELS.has(n));
    let needsInfo = false;
    if (roleLabels.length) {
      if (i.state.type === "started") {
        notes.push(`已开工票上的 ${roleLabels.join(" / ")} 视为过期，不回退待分诊`);
      } else {
        status = "unstarted_2";
        needsInfo = roleLabels.includes("needs-info");
      }
    }

    const labels = [];
    for (const name of rawLabels) {
      if (STATUS_ROLE_LABELS.has(name)) continue;
      const mapped = LABEL_MAP[name];
      if (!mapped) notes.push(`未知标签 ${name} 已丢弃`);
      else if (!labels.includes(mapped)) labels.push(mapped);
    }

    const assigneeEmail = needsInfo ? i.creator?.email : i.assignee?.email;
    const assigneeId = memberIdByEmail.get(assigneeEmail) ?? defaultAssigneeId;

    const externalBlockers = (blockersOf.get(i.identifier) ?? []).filter(
      (b) => parentOf(byId.get(b)) !== parent || parent === null,
    );
    const stage = parent ? stageOf(i.identifier) : null;
    if (cycles.has(i.identifier)) notes.push("兄弟阻塞成环，stage 取 1");

    // 跨父票阻塞仍开放 ⇒ 已阻塞 + 点名 blocker 的评论（ADR-0309 D5）。
    // 待分诊优先：没分诊的票先过分诊，阻塞只记备注（正文里也有），分诊后再推 blocked。
    const comments = [];
    if (externalBlockers.length) {
      if (status === "unstarted_2") {
        notes.push(
          `跨父票阻塞 ${externalBlockers.join(", ")} 仍开放；待分诊优先，分诊后再推 blocked`,
        );
      } else {
        status = "blocked";
        comments.push(
          [
            BLOCKED_HEADING,
            "",
            `迁移时被这些跨父票的开放票挡住（Linear 原票号；迁移后的票号见各原票的 \`→ SIG-\` 指针评论或 Multica metadata \`linear_id\`）：`,
            "",
            ...externalBlockers.map((b) => `- ${b}`),
            "",
            "blocker 结束后把本票推回原状态。",
          ].join("\n"),
        );
      }
    }
    if (needsInfo) {
      comments.push(
        [
          TRIAGE_NOTES_HEADING,
          "",
          `迁移自 Linear ${i.identifier} 时带 \`needs-info\`：负责人已改为提出者，请补全缺的信息后交回分诊。`,
          "原讨论见正文「Linear 评论摘要」与原票链接。",
        ].join("\n"),
      );
    }

    const pointerComment = (i.comments?.nodes ?? []).find((c) => POINTER.test(c.body ?? ""));

    return {
      linearId: i.identifier,
      linearUuid: i.id,
      title: i.title,
      linearState: i.state.name,
      status,
      labels,
      labelIds: labels.map((n) => LABEL_IDS[n]),
      parent,
      stage,
      priority: PRIORITY[i.priority ?? 0] ?? "none",
      assigneeId,
      needsInfo,
      externalBlockers,
      notes,
      comments,
      linearPointer: pointerComment ? pointerComment.body.match(POINTER)[1] : null,
      description: buildDescription(i, {
        status,
        rawLabels,
        originalParent,
        externalBlockers,
        notes,
      }),
    };
  });

  // 父票先建：按祖先深度升序，同深度按票号升序
  const depth = (e) => {
    let d = 0;
    for (let p = e.parent; p; p = parentOf(byId.get(p))) d += 1;
    return d;
  };
  const num = (id) => Number(id.split("-")[1]) || 0;
  entries.sort((a, b) => depth(a) - depth(b) || num(a.linearId) - num(b.linearId));

  return { entries, excluded };
}
