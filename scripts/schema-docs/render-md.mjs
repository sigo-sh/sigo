// Markdown 版数据字典：给 AI 读（也能在 GitHub 上看）。紧凑、全量、无装饰。

const cell = (s) =>
  String(s ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\n/g, " ");

export function constraintText(c) {
  const parts = [];
  if (c.pk) parts.push("PK");
  if (c.unique) parts.push("UQ");
  if (c.references)
    parts.push(
      `FK→${c.references.table}.${c.references.column}${c.references.onDelete !== "NO ACTION" ? ` ON DELETE ${c.references.onDelete}` : ""}`,
    );
  if (c.notNull && !c.pk) parts.push("NOT NULL");
  if (c.default !== null && c.default !== undefined) parts.push(`DEFAULT ${c.default}`);
  for (const ck of c.checks) parts.push(`CHECK(${ck})`);
  return parts.join(" · ");
}

export function renderMarkdown(store, schema, ann) {
  const L = [];
  const aggOf = new Map();
  for (const ag of ann.aggregates) for (const t of ag.tables) aggOf.set(t, ag.name);
  const firstMigration = schema.migrations[0]?.id;

  L.push(
    `<!-- 生成文件，勿手改。改语义：docs/data/${store.id}/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build ${store.id} -->`,
  );
  L.push(`# ${schema.title} 数据字典`, "");
  L.push(`> ${ann.store.oneLiner}`, ">", `> ${ann.store.notOwns}`, "");
  L.push(`- 引擎：${store.engine}；绑定：${store.binding}`);
  L.push(
    `- 迁移：\`${schema.migrationsDir}\`（${schema.migrations.map((m) => m.file).join("、")}）`,
  );
  L.push(
    `- 迁移指纹：\`${schema.digest}\`${ann.reviewedDigest === schema.digest ? "（语义层已对齐）" : "（⚠️ 语义层未对齐，需复核）"}`,
  );
  L.push(`- 通用语言：[${ann.store.language}](../../../${ann.store.language})`);
  L.push(
    `- 人读版：[${store.id}.html](./${store.id}.html)；结构原始数据：[schema.json](./schema.json)`,
    "",
  );

  L.push("## 约定", "");
  for (const c of ann.store.conventions) L.push(`- ${c}`);
  L.push("");

  L.push("## 板块与表", "");
  L.push("| 板块 | 回答的问题 | 表 |", "|---|---|---|");
  for (const m of ann.modules) {
    const ts = schema.tables
      .filter((t) => ann.tables[t.name].module === m.id)
      .map((t) => `\`${t.name}\``);
    L.push(`| ${m.name} | ${cell(m.question)} | ${ts.join(" ")} |`);
  }
  L.push("");

  L.push("## 聚合（DDD）", "");
  for (const ag of ann.aggregates) {
    L.push(`### ${ag.name}${ag.kind === "supporting" ? "（辅助）" : ""}`, "");
    L.push(`- 根：\`${ag.root}\`；成员表：${ag.tables.map((t) => `\`${t}\``).join("、")}`);
    L.push(`- ${ag.summary}`);
    if (ag.domainObjects.length) {
      L.push("- 领域对象：");
      for (const d of ag.domainObjects)
        L.push(`  - \`${d.name}\` — \`${d.file}\`${d.note ? `：${d.note}` : ""}`);
    }
    L.push("", "| 不变量 | 保证方 | 位置 |", "|---|---|---|");
    for (const iv of ag.invariants)
      L.push(`| ${cell(iv.rule)} | ${iv.enforcedBy} | ${cell(iv.where)} |`);
    L.push("");
    for (const lc of ag.lifecycles) {
      L.push(`生命周期「${lc.name}」：${lc.states.join(" / ")}`, "");
      for (const tr of lc.transitions) L.push(`- ${tr.from} → ${tr.to}：${tr.on}`);
      L.push("");
    }
  }
  L.push(
    "保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。",
    "",
  );

  L.push("## 表结构", "");
  for (const t of schema.tables) {
    const a = ann.tables[t.name];
    L.push(`### \`${t.name}\` — ${a.zh}`, "");
    L.push(`${a.purpose}`, "");
    L.push(
      `聚合：${aggOf.get(t.name)} · 主键：(${t.primaryKey.join(", ")}) · 引入：${t.introducedIn}${t.withoutRowid ? " · WITHOUT ROWID" : ""}`,
      "",
    );
    L.push("| 字段 | 类型 | 约束 | 含义 | 迁移 |", "|---|---|---|---|---|");
    for (const c of t.columns)
      L.push(
        `| \`${c.name}\` | ${c.type} | ${cell(constraintText(c))} | ${cell(a.columns[c.name])} | ${c.introducedIn}${c.introducedIn !== t.introducedIn && c.introducedIn !== firstMigration ? " (ALTER)" : ""} |`,
      );
    L.push("");
    if (t.checks.length) L.push(`表级 CHECK：${t.checks.map((x) => `\`${x}\``).join("；")}`, "");
    const idx = t.indexes.map(
      (i) =>
        `- ${i.unique ? "UNIQUE " : ""}${i.name ?? "(约束)"} (${i.columns.join(", ")})${i.where ? ` WHERE ${i.where}` : ""}`,
    );
    if (idx.length) L.push("索引：", ...idx, "");
    if (t.triggers.length)
      L.push("触发器：", ...t.triggers.map((tr) => "```sql\n" + tr.sql + "\n```"), "");
    if (schema.seed[t.name]) L.push(`种子行：\`${JSON.stringify(schema.seed[t.name])}\``, "");
  }

  L.push("## 写路径", "");
  L.push("| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |", "|---|---|---|---|---|");
  for (const w of ann.writePaths)
    L.push(
      `| ${cell(w.op)} | ${w.writes.map((t) => `\`${t}\``).join(" ")} | ${w.atomic} | \`${w.file}\` | ${cell(w.note)} |`,
    );
  L.push("");

  L.push("## 跨库 / 链上引用（无外键）", "");
  for (const x of ann.crossStore)
    L.push(`- \`${x.column}\` ↔ ${x.target}${x.note ? `：${x.note}` : ""}`);
  L.push("");

  L.push("## 保留与清理", "");
  for (const r of ann.retention) L.push(`- \`${r.table}\`：${r.rule}`);
  L.push("");

  L.push("## 敏感度", "");
  L.push("| 字段 | 级别 | 说明 |", "|---|---|---|");
  for (const s of ann.sensitivity) L.push(`| \`${s.column}\` | ${s.level} | ${cell(s.note)} |`);
  L.push("", "未列出的字段视为 internal。", "");

  L.push("## 业务流程", "");
  for (const s of ann.stories) {
    L.push(`### ${s.icon} ${s.title}`, "");
    s.steps.forEach((st, i) => L.push(`${i + 1}. ${st.text}${st.note ? `（${st.note}）` : ""}`));
    L.push("");
  }

  L.push("## 设计要点", "");
  for (const d of ann.designNotes) L.push(`- **${d.title}**：${d.body}`);
  L.push("");

  L.push("## 关系图", "", "```mermaid", "erDiagram");
  for (const t of schema.tables) {
    for (const c of t.columns) {
      if (c.references) L.push(`  ${c.references.table} ||--o{ ${t.name} : "${c.name}"`);
    }
  }
  for (const r of ann.relations)
    L.push(`  ${r.from} ||..o{ ${r.to} : "${r.label.replace(/"/g, "'")}"`);
  for (const t of schema.tables) {
    L.push(`  ${t.name} {`);
    for (const c of t.columns)
      L.push(
        `    ${c.type.replace(/\s+/g, "_")} ${c.name}${c.pk ? " PK" : c.references ? " FK" : c.unique ? " UK" : ""}`,
      );
    L.push("  }");
  }
  L.push("```", "");
  return L.join("\n");
}
