// 语义层体检：结构由迁移提取，语义层（annotations.json）必须逐表逐字段覆盖、引用必须存在、指纹必须对齐。
import fs from "node:fs";
import path from "node:path";

import { edgeLabel, erBoxes, erEdges } from "./layout.mjs";

const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const TODO = /^\s*TODO\b/;

export function checkAnnotations(root, schema, ann) {
  const missing = [];
  const dangling = [];
  const warnings = [];
  const tableNames = new Set(schema.tables.map((t) => t.name));
  const colsOf = new Map(schema.tables.map((t) => [t.name, new Set(t.columns.map((c) => c.name))]));
  const hasColumn = (ref) => {
    const [table, column] = ref.split(".");
    return colsOf.get(table)?.has(column) ?? false;
  };
  const blank = (v) => typeof v !== "string" || v.trim() === "" || TODO.test(v);

  // 顶层字段
  for (const key of [
    "store",
    "modules",
    "tables",
    "aggregates",
    "writePaths",
    "relations",
    "crossStore",
    "retention",
    "sensitivity",
    "stories",
    "designNotes",
  ]) {
    if (ann[key] === undefined) missing.push(`顶层缺 "${key}"`);
  }
  for (const key of ["oneLiner", "notOwns", "language"])
    if (blank(ann.store?.[key])) missing.push(`store.${key} 未填写`);
  if (ann.store?.language && !fs.existsSync(path.join(root, ann.store.language)))
    dangling.push(`store.language 指向不存在的文件 ${ann.store.language}`);

  const moduleIds = new Set((ann.modules ?? []).map((m) => m.id));

  // 表与字段：双向覆盖
  for (const t of schema.tables) {
    const a = ann.tables?.[t.name];
    if (!a) {
      missing.push(`表 ${t.name} 没有注解`);
      continue;
    }
    for (const key of ["zh", "purpose"]) if (blank(a[key])) missing.push(`${t.name}.${key} 未填写`);
    if (!moduleIds.has(a.module))
      missing.push(`${t.name}.module "${a.module ?? ""}" 不在 modules 里`);
    for (const c of t.columns)
      if (blank(a.columns?.[c.name])) missing.push(`字段 ${t.name}.${c.name} 没有含义`);
    for (const col of Object.keys(a.columns ?? {}))
      if (!colsOf.get(t.name).has(col)) dangling.push(`注解字段 ${t.name}.${col} 在迁移里不存在`);
    for (const col of a.er ?? [])
      if (!colsOf.get(t.name).has(col)) dangling.push(`${t.name}.er 引用不存在的字段 ${col}`);
  }
  for (const name of Object.keys(ann.tables ?? {}))
    if (!tableNames.has(name)) dangling.push(`注解表 ${name} 在迁移里不存在`);

  // 聚合：每张表恰好归属一个条目
  const owner = new Map();
  for (const ag of ann.aggregates ?? []) {
    if (!ag.tables?.includes(ag.root))
      dangling.push(`聚合 ${ag.name} 的 root ${ag.root} 不在它自己的 tables 里`);
    for (const t of ag.tables ?? []) {
      if (!tableNames.has(t)) dangling.push(`聚合 ${ag.name} 引用不存在的表 ${t}`);
      else if (owner.has(t)) dangling.push(`表 ${t} 同时属于聚合 ${owner.get(t)} 和 ${ag.name}`);
      else owner.set(t, ag.name);
    }
    if (blank(ag.summary)) missing.push(`聚合 ${ag.name}.summary 未填写`);
    if (ag.kind === "aggregate" && !(ag.invariants?.length > 0))
      missing.push(`聚合 ${ag.name} 没有不变量`);
    for (const d of ag.domainObjects ?? [])
      if (!fs.existsSync(path.join(root, d.file)))
        dangling.push(`聚合 ${ag.name} 的领域对象 ${d.name} 指向不存在的文件 ${d.file}`);
    for (const lc of ag.lifecycles ?? []) {
      const states = new Set(lc.states);
      for (const tr of lc.transitions)
        for (const s of [tr.from, tr.to])
          if (!states.has(s))
            dangling.push(`聚合 ${ag.name} 生命周期「${lc.name}」的状态「${s}」不在 states 里`);
    }
  }
  for (const t of tableNames)
    if (!owner.has(t)) missing.push(`表 ${t} 没有归属任何聚合（不是业务实体就用 kind=supporting）`);

  // 写路径
  const written = new Set();
  for (const w of ann.writePaths ?? []) {
    if (!fs.existsSync(path.join(root, w.file)))
      dangling.push(`写路径 ${w.op} 指向不存在的文件 ${w.file}`);
    for (const t of w.writes) {
      if (!tableNames.has(t)) dangling.push(`写路径 ${w.op} 写不存在的表 ${t}`);
      written.add(t);
    }
  }
  for (const t of tableNames)
    if (!written.has(t)) warnings.push(`表 ${t} 没有出现在任何写路径里（只读种子表可忽略）`);

  // 其他引用
  for (const r of ann.relations ?? [])
    for (const t of [r.from, r.to])
      if (!tableNames.has(t)) dangling.push(`关系 ${r.from}→${r.to} 引用不存在的表 ${t}`);
  for (const x of ann.crossStore ?? [])
    if (!hasColumn(x.column)) dangling.push(`跨库引用 ${x.column} 不存在`);
  for (const s of ann.sensitivity ?? [])
    if (!hasColumn(s.column)) dangling.push(`敏感度 ${s.column} 不存在`);
  const retained = new Set();
  for (const r of ann.retention ?? []) {
    if (!tableNames.has(r.table)) dangling.push(`保留策略引用不存在的表 ${r.table}`);
    retained.add(r.table);
  }
  for (const t of tableNames) if (!retained.has(t)) missing.push(`表 ${t} 没有保留 / 清理策略`);

  // 布局：要么全给要么全不给；不重叠
  const laid = schema.tables.filter((t) => ann.tables?.[t.name]?.layout);
  if (laid.length > 0 && laid.length < schema.tables.length) {
    for (const t of schema.tables)
      if (!ann.tables?.[t.name]?.layout) missing.push(`表 ${t.name} 缺 layout（其余表都有坐标）`);
  } else {
    const boxes = erBoxes(schema, ann);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (hit(a, b)) warnings.push(`关系图里 ${a.name} 与 ${b.name} 重叠`);
      }
    const labels = erEdges(schema, ann, boxes).map((e) => ({
      ...edgeLabel(e),
      edge: `${e.from}→${e.to}`,
    }));
    for (const l of labels)
      for (const b of boxes)
        if (hit(l, b))
          warnings.push(
            `关系图连线标签「${l.text}」（${l.edge}）压住表框 ${b.name}：缩短标签或调 layout`,
          );
    for (let i = 0; i < labels.length; i++)
      for (let j = i + 1; j < labels.length; j++)
        if (hit(labels[i], labels[j]))
          warnings.push(`关系图连线标签「${labels[i].text}」与「${labels[j].text}」互相压住`);
  }

  const stale = ann.reviewedDigest !== schema.digest;
  return { missing, dangling, warnings, stale };
}

// 与仓库里已提交的 schema.json 比较，告诉 agent 这次迁移改了什么（语义复核的范围）。
export function diffSchema(previous, next) {
  if (!previous) return ["（首次生成，没有旧 schema.json）"];
  const out = [];
  const prev = new Map(previous.tables.map((t) => [t.name, t]));
  const curr = new Map(next.tables.map((t) => [t.name, t]));
  for (const [name, t] of curr) {
    const old = prev.get(name);
    if (!old) {
      out.push(`+ 表 ${name}`);
      continue;
    }
    const oc = new Map(old.columns.map((c) => [c.name, c]));
    for (const c of t.columns) {
      const o = oc.get(c.name);
      if (!o) out.push(`+ 字段 ${name}.${c.name}`);
      else if (
        JSON.stringify({ ...o, introducedIn: 0 }) !== JSON.stringify({ ...c, introducedIn: 0 })
      )
        out.push(`~ 字段 ${name}.${c.name}（类型 / 约束 / 引用变了）`);
    }
    for (const c of old.columns)
      if (!t.columns.some((x) => x.name === c.name)) out.push(`- 字段 ${name}.${c.name}`);
    if (JSON.stringify(old.indexes) !== JSON.stringify(t.indexes))
      out.push(`~ 表 ${name} 的索引变了`);
    if (JSON.stringify(old.checks) !== JSON.stringify(t.checks))
      out.push(`~ 表 ${name} 的表级 CHECK 变了`);
    if (JSON.stringify(old.triggers) !== JSON.stringify(t.triggers))
      out.push(`~ 表 ${name} 的触发器变了`);
  }
  for (const name of prev.keys()) if (!curr.has(name)) out.push(`- 表 ${name}`);
  return out;
}
