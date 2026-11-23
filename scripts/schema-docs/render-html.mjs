// HTML 版数据字典：给人读。单文件、零外部依赖、静态内容（关系图是服务端算好的 SVG），
// 另把 schema + annotations 原样嵌进 <script type="application/json" id="schema-doc"> 供机器读取。
import { canvasHeight, COLORS, edgeLabel, ER, erBoxes, erEdges } from "./layout.mjs";
import { constraintText } from "./render-md.mjs";

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
// 注解里的轻量标记：`code` 与 **粗体**
const rich = (s) =>
  esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");

const ENFORCED = {
  db: ["数据库", "约束 / 索引 / 触发器"],
  sql: ["SQL", "仓储里的条件写 / batch"],
  domain: ["领域代码", "domain 层规则"],
  external: ["外部", "链上等外部权威"],
};
const LEVEL = { secret: "机密", personal: "个人数据", internal: "内部", public: "公开" };

export function renderHtml(store, schema, ann) {
  const moduleOf = new Map(ann.modules.map((m) => [m.id, m]));
  const colorOf = (table) => COLORS[moduleOf.get(ann.tables[table]?.module)?.color] ?? COLORS.gray;
  const aggOf = new Map();
  for (const ag of ann.aggregates) for (const t of ag.tables) aggOf.set(t, ag);
  const firstMigration = schema.migrations[0]?.id;
  const colCount = schema.tables.reduce((n, t) => n + t.columns.length, 0);
  const aligned = ann.reviewedDigest === schema.digest;
  const tag = (t) => `<code class="tt" style="--c:${colorOf(t)}">${esc(t)}</code>`;

  // ── 概览 ──
  const overview = `
  <section class="hero">
    <span class="tag">${esc(store.engine)} · ${esc(store.binding)} · ${esc(store.context)}</span>
    <h1>${esc(schema.title)}</h1>
    <p class="lead">${rich(ann.store.oneLiner)}</p>
    <p class="lead dim">${rich(ann.store.notOwns)}</p>
    <div class="pills">
      <span class="pill"><b>${schema.tables.length}</b> 张表</span>
      <span class="pill"><b>${colCount}</b> 个字段</span>
      <span class="pill"><b>${ann.aggregates.filter((a) => a.kind === "aggregate").length}</b> 个聚合</span>
      <span class="pill"><b>${schema.migrations.length}</b> 个迁移</span>
      <span class="pill ${aligned ? "ok" : "warn"}">${aligned ? "语义层已对齐" : "⚠️ 语义层未对齐"} · <span class="mono">${esc(schema.digest)}</span></span>
    </div>
  </section>

  <h2>板块<small>颜色贯穿全文</small></h2>
  <div class="grid">
    ${ann.modules
      .map((m) => {
        const tables = schema.tables.filter((t) => ann.tables[t.name].module === m.id);
        return `<div class="card">
        <h3><span class="dot" style="background:${COLORS[m.color]}"></span>${esc(m.name)}</h3>
        <p class="meta">「${esc(m.question)}」</p>
        ${tables.map((t) => `<a class="tbl" href="#t-${t.name}" data-goto="fields"><div class="n">${esc(t.name)}</div><div class="d">${esc(ann.tables[t.name].zh)}</div></a>`).join("")}
      </div>`;
      })
      .join("")}
  </div>

  <h2>全库约定</h2>
  <ul class="list">${ann.store.conventions.map((c) => `<li>${rich(c)}</li>`).join("")}</ul>

  <h2>业务流程<small>跟着流程看表怎么变</small></h2>
  ${ann.stories
    .map(
      (s) =>
        `<div class="story"><h3>${esc(s.icon)} ${esc(s.title)}</h3><ol class="steps">${s.steps
          .map(
            (st) =>
              `<li>${rich(st.text)}${st.note ? `<div class="t">${rich(st.note)}</div>` : ""}</li>`,
          )
          .join("")}</ol></div>`,
    )
    .join("")}

  <h2>设计要点</h2>
  <div class="tips">${ann.designNotes.map((d) => `<div class="tip"><b>${esc(d.title)}</b><span>${rich(d.body)}</span></div>`).join("")}</div>`;

  // ── 领域模型 ──
  const allWritten = schema.tables.map((t) => t.name);
  const domain = `
  <h2>聚合<small>每张表恰好属于一个聚合；kind=supporting 是辅助表</small></h2>
  <p class="lead">通用语言（术语定义）以 <code>${esc(ann.store.language)}</code> 为准，这里不重复。</p>
  ${ann.aggregates
    .map(
      (ag) => `<div class="agg" id="a-${esc(ag.name)}" style="--c:${colorOf(ag.root)}">
    <div class="agg-h"><h3>${esc(ag.name)}</h3>${ag.kind === "supporting" ? '<span class="chip">辅助</span>' : '<span class="chip on">聚合</span>'}
      <span class="agg-t">根 ${tag(ag.root)}${ag.tables
        .filter((t) => t !== ag.root)
        .map((t) => ` + ${tag(t)}`)
        .join("")}</span></div>
    <p class="meta">${rich(ag.summary)}</p>
    ${
      ag.domainObjects.length
        ? `<div class="sub">领域对象</div><ul class="objs">${ag.domainObjects
            .map(
              (d) =>
                `<li><code>${esc(d.name)}</code> <span class="path">${esc(d.file)}</span>${d.note ? `<span class="dim"> — ${rich(d.note)}</span>` : ""}</li>`,
            )
            .join("")}</ul>`
        : ""
    }
    ${
      ag.invariants.length
        ? `<div class="sub">不变量与保证方</div><div class="scroll"><table class="inv">${ag.invariants
            .map(
              (iv) =>
                `<tr><td>${rich(iv.rule)}</td><td><span class="by ${iv.enforcedBy}" title="${esc(ENFORCED[iv.enforcedBy]?.[1])}">${esc(ENFORCED[iv.enforcedBy]?.[0] ?? iv.enforcedBy)}</span></td><td class="dim">${rich(iv.where)}</td></tr>`,
            )
            .join("")}</table></div>`
        : ""
    }
    ${ag.lifecycles
      .map(
        (lc) => `<div class="sub">生命周期 · ${esc(lc.name)}</div>
      <div class="states">${lc.states.map((s) => `<span class="state">${esc(s)}</span>`).join("")}</div>
      <ul class="trans">${lc.transitions.map((tr) => `<li><span class="state sm">${esc(tr.from)}</span><span class="arr">→</span><span class="state sm">${esc(tr.to)}</span><span class="dim">${rich(tr.on)}</span></li>`).join("")}</ul>`,
      )
      .join("")}
  </div>`,
    )
    .join("")}
  <p class="legend-line">保证方：${Object.entries(ENFORCED)
    .map(([k, [n, d]]) => `<span class="by ${k}">${n}</span> ${d}`)
    .join("　")}</p>

  <h2>写路径矩阵<small>哪个仓储方法写哪几张表</small></h2>
  <div class="scroll"><table class="matrix">
    <tr><th>操作</th><th>原子性</th>${allWritten.map((t) => `<th class="vt"><span style="color:${colorOf(t)}">${esc(t)}</span></th>`).join("")}</tr>
    ${ann.writePaths
      .map(
        (w) =>
          `<tr><td><b>${esc(w.op)}</b><div class="path">${esc(w.file)}</div>${w.note ? `<div class="dim sm">${rich(w.note)}</div>` : ""}</td><td><span class="chip ${w.atomic === "batch" ? "on" : ""}">${w.atomic}</span></td>${allWritten
            .map(
              (t) =>
                `<td class="mk">${w.writes.includes(t) ? `<span style="color:${colorOf(t)}">●</span>` : ""}</td>`,
            )
            .join("")}</tr>`,
      )
      .join("")}
  </table></div>

  <h2>跨库 / 链上引用<small>都没有外键，靠应用层维持</small></h2>
  <div class="scroll"><table class="map">
    <tr><th>本库字段</th><th>对应</th><th>说明</th></tr>
    ${ann.crossStore.map((x) => `<tr><td><code>${esc(x.column)}</code></td><td>${rich(x.target)}</td><td class="dim">${rich(x.note)}</td></tr>`).join("")}
  </table></div>

  <h2>保留与清理</h2>
  <div class="scroll"><table class="map">
    <tr><th>表</th><th>规则</th></tr>
    ${ann.retention.map((r) => `<tr><td>${tag(r.table)}</td><td>${rich(r.rule)}</td></tr>`).join("")}
  </table></div>

  <h2>敏感度<small>未列出的字段视为「内部」</small></h2>
  <div class="scroll"><table class="map">
    <tr><th>字段</th><th>级别</th><th>说明</th></tr>
    ${ann.sensitivity.map((s) => `<tr><td><code>${esc(s.column)}</code></td><td><span class="lv ${s.level}">${LEVEL[s.level]}</span></td><td class="dim">${rich(s.note)}</td></tr>`).join("")}
  </table></div>`;

  // ── 全部字段 ──
  const fields = `
  <h2>全部字段<small>${schema.migrations.length} 个迁移叠加后的最终结构 · 由迁移自动提取</small></h2>
  <p class="lead"><span class="mig new">0003</span> 绿色迁移号表示该字段由后续迁移 <code>ALTER TABLE</code> 加入。点表名展开。</p>
  <div class="fbar"><input id="fq" placeholder="搜字段名、约束或含义，例如 agent、version、过期…" /><button data-all="1">全部展开</button><button data-all="0">全部收起</button></div>
  ${schema.tables
    .map((t) => {
      const a = ann.tables[t.name];
      const ag = aggOf.get(t.name);
      return `<details class="ft" id="t-${t.name}" data-t="${esc(t.name)}">
    <summary><span class="dot" style="background:${colorOf(t.name)}"></span><span class="n">${esc(t.name)}</span><span class="z">${esc(a.zh)}</span><span class="cnt">${t.columns.length} 字段${t.indexes.length ? ` · ${t.indexes.length} 索引` : ""}${t.triggers.length ? ` · ${t.triggers.length} 触发器` : ""}</span></summary>
    <div class="fp">${rich(a.purpose)}<div class="dim sm">聚合 <a href="#a-${esc(ag?.name)}" data-goto="domain">${esc(ag?.name)}</a> · 主键 (${t.primaryKey.map(esc).join(", ")}) · 引入于 ${esc(t.introducedIn)}${t.withoutRowid ? " · WITHOUT ROWID" : ""}</div></div>
    <div class="scroll"><table class="fields"><tr><th>字段</th><th>类型</th><th>约束</th><th>含义</th><th>迁移</th></tr>
    ${t.columns
      .map((c) => {
        const cons = constraintText(c);
        const late = c.introducedIn !== t.introducedIn && c.introducedIn !== firstMigration;
        const badges =
          (c.pk ? '<span class="k pk">PK</span>' : "") +
          (c.references ? '<span class="k fk">FK</span>' : "") +
          (c.unique ? '<span class="k uq">UQ</span>' : "");
        return `<tr data-s="${esc(`${c.name} ${cons} ${a.columns[c.name]}`.toLowerCase())}"><td>${badges}${esc(c.name)}</td><td class="ty">${esc(c.type)}</td><td class="cs">${esc(cons)}</td><td class="ds">${rich(a.columns[c.name])}${c.sqlComment ? `<div class="dim sm">SQL 注释：${esc(c.sqlComment)}</div>` : ""}</td><td><span class="mig ${late ? "new" : ""}">${esc(c.introducedIn)}</span></td></tr>`;
      })
      .join("")}
    </table></div>
    ${
      t.checks.length || t.indexes.length || t.triggers.length || schema.seed[t.name]
        ? `<div class="idx">
      ${t.checks.length ? `表级 CHECK${t.checks.map((x) => `<div>${esc(x)}</div>`).join("")}` : ""}
      ${t.indexes.length ? `索引 / 唯一约束${t.indexes.map((i) => `<div>${i.unique ? "UNIQUE " : ""}${esc(i.name ?? "(约束)")} (${esc(i.columns.join(", "))})${i.where ? ` WHERE ${esc(i.where)}` : ""}</div>`).join("")}` : ""}
      ${t.triggers.length ? `触发器${t.triggers.map((tr) => `<pre>${esc(tr.sql)}</pre>`).join("")}` : ""}
      ${schema.seed[t.name] ? `种子行<div>${esc(JSON.stringify(schema.seed[t.name]))}</div>` : ""}
    </div>`
        : ""
    }
  </details>`;
    })
    .join("")}`;

  // ── 关系图 ──
  const boxes = erBoxes(schema, ann);
  const edges = erEdges(schema, ann, boxes);
  const H = canvasHeight(boxes);
  const svgEdges = edges
    .map((e) => {
      const [x1, y1] = e.pA;
      const [x2, y2] = e.pB;
      const horiz = e.sideA === "l" || e.sideA === "r";
      const d =
        e.from === e.to
          ? `M${x1} ${y1} C${x1 + 112} ${y1},${x2 + 112} ${y2},${x2} ${y2}`
          : horiz
            ? `M${x1} ${y1} C${(x1 + x2) / 2} ${y1},${(x1 + x2) / 2} ${y2},${x2} ${y2}`
            : `M${x1} ${y1} C${x1} ${(y1 + y2) / 2},${x2} ${(y1 + y2) / 2},${x2} ${y2}`;
      const fk = e.kind === "fk";
      const l = edgeLabel(e);
      return `<path d="${d}" fill="none" stroke="${fk ? "#8b8b96" : "#6b6b76"}" stroke-width="1.6"${fk ? ' marker-end="url(#many)"' : ' stroke-dasharray="6 5" marker-end="url(#arrow)"'}/>
      <rect x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" rx="6" fill="#07070c" stroke="#22232a"/><text x="${l.mx}" y="${l.my + 4}" text-anchor="middle" font-size="12" fill="#b5b5c0">${esc(l.text)}</text>`;
    })
    .join("\n");
  const svgBoxes = boxes
    .map(
      (
        b,
      ) => `<g><a href="#t-${b.name}" data-goto="fields"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="12" fill="#1a1a20" stroke="${b.color}" stroke-opacity=".75" stroke-width="1.3"/>
      <rect x="${b.x}" y="${b.y}" width="5" height="${b.h}" rx="2" fill="${b.color}"/>
      <text x="${b.x + 16}" y="${b.y + 22}" font-size="14" font-weight="700" fill="#ececf1" class="m">${esc(b.name)}</text>
      <text x="${b.x + 16}" y="${b.y + 38}" font-size="11.5" fill="${b.color}">${esc(b.zh)}</text>
      <line x1="${b.x + 12}" x2="${b.x + b.w - 12}" y1="${b.y + ER.head + 2}" y2="${b.y + ER.head + 2}" stroke="#2a2b31"/>
      ${b.rows
        .map((c, i) => {
          const mark = c.pk ? "PK" : c.references ? "FK" : c.unique ? "UQ" : "";
          const y = b.y + ER.head + 18 + i * ER.row;
          return `<text x="${b.x + 16}" y="${y}" font-size="12" fill="#c9c9d3" class="m">${esc(c.name)}</text>${mark ? `<text x="${b.x + b.w - 14}" y="${y}" font-size="10" text-anchor="end" font-weight="700" fill="${mark === "PK" ? COLORS.amber : mark === "FK" ? COLORS.blue : COLORS.violet}">${mark}</text>` : ""}`;
        })
        .join("")}</a></g>`,
    )
    .join("\n");
  const er = `
  <h2>关系图<small>实线 = 数据库外键（乌鸦脚在「多」端）· 虚线 = 逻辑关联 / 流程 · 点表框跳到字段</small></h2>
  <div class="er"><div class="scroll"><svg viewBox="0 0 ${ER.width} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(schema.title)} 关系图">
    <defs><marker id="many" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" orient="auto-start-reverse"><path d="M11 6 L1 1 M11 6 L1 11 M11 6 L1 6" stroke="#8b8b96" stroke-width="1.4" fill="none"/></marker>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="#6b6b76"/></marker></defs>
    ${svgEdges}
    ${svgBoxes}
  </svg></div>
  <div class="legend">${ann.modules.map((m) => `<span><i class="dot" style="background:${COLORS[m.color]}"></i>${esc(m.name)}</span>`).join("")}<span><i class="ln"></i>外键 1 ─&lt; N</span><span><i class="ln dash"></i>逻辑关联 / 流程</span></div></div>`;

  const data = JSON.stringify({ schema, annotations: ann }).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="generator" content="scripts/schema-docs · ${esc(schema.digest)}" />
<title>${esc(schema.title)} 数据字典 · Sigla</title>
<!-- 生成文件，勿手改。AI 读者：同目录 ${store.id}.md 是同内容的 Markdown；本页末尾 id=schema-doc 的 application/json 脚本块是完整结构化数据。 -->
<style>${CSS}</style>
</head>
<body>
<nav class="tabs"><div class="wrap-n">
  <span class="brand">${esc(schema.title)}</span>
  <button data-tab="overview" class="on">概览</button><button data-tab="domain">领域模型</button><button data-tab="fields">全部字段</button><button data-tab="er">关系图</button>
</div></nav>
<div class="wrap">
  <section data-panel="overview">${overview}</section>
  <section data-panel="domain" hidden>${domain}</section>
  <section data-panel="fields" hidden>${fields}</section>
  <section data-panel="er" hidden>${er}</section>
  <footer>由 <code>pnpm schema-docs build ${store.id}</code> 生成 · 结构来源 <code>${esc(schema.migrationsDir)}</code> · 语义来源 <code>docs/data/${store.id}/annotations.json</code> · 指纹 <code>${esc(schema.digest)}</code></footer>
</div>
<script type="application/json" id="schema-doc">${data}</script>
<script>${JS}</script>
</body>
</html>
`;
}

const CSS = `
:root{--bg:#07070c;--card:#111117;--card2:#1a1a20;--chip:#2a2b31;--border:#22232a;--fg:#ececf1;--muted:#9a9aa6;--dim:#6b6b76;
--blue:#4f8cff;--amber:#f5a524;--violet:#a78bfa;--green:#2fd08a;--red:#ff5d6c;
--font:"Inter",-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif;--mono:ui-monospace,SFMono-Regular,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--font);font-size:15px;line-height:1.65}
a{color:inherit;text-decoration:none}
.wrap{max-width:1160px;margin:0 auto;padding:28px 20px 80px}
.tabs{position:sticky;top:0;z-index:5;background:#07070ce6;backdrop-filter:blur(10px);border-bottom:1px solid var(--border)}
.wrap-n{max-width:1160px;margin:0 auto;padding:10px 20px;display:flex;gap:6px;align-items:center;overflow-x:auto}
.brand{font-weight:700;margin-right:12px;white-space:nowrap}
.tabs button{background:none;border:0;color:var(--muted);font:inherit;font-size:14px;padding:7px 14px;border-radius:99px;cursor:pointer;white-space:nowrap}
.tabs button.on{background:var(--chip);color:var(--fg)}
h1{font-size:30px;line-height:1.25;margin:0 0 8px;font-weight:700}
h2{font-size:20px;margin:48px 0 8px;font-weight:650}
h2 small{color:var(--dim);font-weight:500;font-size:13px;margin-left:8px}
h3{font-size:16px;margin:0 0 6px}
.lead{color:var(--muted);margin:0 0 14px;max-width:820px}
.dim{color:var(--muted)} .sm{font-size:12.5px}
code,.mono,.m{font-family:var(--mono)}
code{font-size:12.5px;background:var(--chip);padding:1px 6px;border-radius:6px;color:#d6d6de}
code.tt{border-left:3px solid var(--c)}
.hero{background:linear-gradient(135deg,#121a2e,#111117 55%);border:1px solid var(--border);border-radius:20px;padding:28px}
.hero .lead{margin-bottom:8px}
.tag{display:inline-block;font-size:12px;color:var(--blue);background:#4f8cff1f;padding:3px 10px;border-radius:99px;margin-bottom:12px}
.pills{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.pill{background:var(--card2);border:1px solid var(--border);border-radius:99px;padding:5px 12px;font-size:13px;color:var(--muted)}
.pill b{color:var(--fg)} .pill.ok{color:var(--green)} .pill.warn{color:var(--amber)}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(250px,1fr))}
.card{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:18px}
.card h3{display:flex;align-items:center;gap:8px}
.meta{color:var(--muted);font-size:13.5px;margin:0 0 12px}
.dot{width:10px;height:10px;border-radius:3px;display:inline-block;flex:none}
.tbl{display:block;background:var(--card2);border-radius:10px;padding:9px 12px;margin-top:8px}
.tbl:hover{background:var(--chip)}
.tbl .n{font-family:var(--mono);font-size:13px;font-weight:600} .tbl .d{color:var(--muted);font-size:13px}
.list{margin:0;padding-left:18px;color:var(--muted)} .list li{margin:4px 0}
.story{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:18px 18px 6px;margin-top:12px}
.steps{list-style:none;margin:0;padding:0;counter-reset:s}
.steps li{position:relative;padding:0 0 14px 38px;counter-increment:s}
.steps li::before{content:counter(s);position:absolute;left:0;top:1px;width:24px;height:24px;border-radius:99px;background:var(--chip);font-size:12px;display:grid;place-items:center;font-weight:600}
.steps li::after{content:"";position:absolute;left:11.5px;top:28px;bottom:2px;width:1px;background:var(--border)}
.steps li:last-child::after{display:none}
.steps .t{color:var(--muted);font-size:13.5px}
.tips{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
.tip{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px 16px}
.tip b{display:block;margin-bottom:4px} .tip span{color:var(--muted);font-size:13.5px}
.agg{background:var(--card);border:1px solid var(--border);border-left:4px solid var(--c);border-radius:16px;padding:18px;margin-top:14px}
.agg-h{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:6px}
.agg-h h3{margin:0;font-size:18px}
.agg-t{color:var(--muted);font-size:13px;margin-left:auto}
.chip{font-size:11.5px;background:var(--chip);color:var(--muted);border-radius:6px;padding:1px 8px}
.chip.on{background:#2fd08a1f;color:var(--green)}
.sub{color:var(--dim);font-size:12px;letter-spacing:.04em;margin:14px 0 6px}
.objs{margin:0;padding-left:18px;font-size:13.5px} .objs li{margin:3px 0}
.path{font-family:var(--mono);font-size:11.5px;color:var(--dim)}
table{border-collapse:collapse}
.inv{width:100%;font-size:13.5px}
.inv td{padding:7px 10px;border-top:1px solid var(--border);vertical-align:top}
.inv td:nth-child(2){white-space:nowrap}
.by{font-size:11px;font-weight:600;border-radius:5px;padding:1px 7px;white-space:nowrap}
.by.db{background:#f5a52426;color:var(--amber)} .by.sql{background:#4f8cff26;color:var(--blue)} .by.domain{background:#a78bfa26;color:var(--violet)} .by.external{background:#2fd08a1f;color:var(--green)}
.legend-line{color:var(--muted);font-size:12.5px;margin-top:14px}
.states{display:flex;flex-wrap:wrap;gap:6px}
.state{background:var(--card2);border:1px solid var(--border);border-radius:99px;padding:2px 10px;font-size:12.5px}
.state.sm{font-size:12px;padding:1px 8px}
.trans{list-style:none;padding:0;margin:8px 0 0;font-size:13px}
.trans li{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:5px 0}
.arr{color:var(--dim)}
.matrix{font-size:13px;background:var(--card);border:1px solid var(--border);border-radius:14px}
.matrix th,.matrix td{padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:top;text-align:left}
.matrix th{color:var(--dim);font-weight:500;font-size:12px;background:var(--card2)}
.matrix th.vt{writing-mode:vertical-rl;transform:rotate(180deg);font-family:var(--mono);font-size:11.5px;white-space:nowrap;padding:10px 6px}
.matrix td.mk{text-align:center;font-size:15px;min-width:28px}
.matrix tr:last-child td{border-bottom:none}
table.map{width:100%;background:var(--card);border:1px solid var(--border);border-radius:14px;font-size:13.5px}
.map th,.map td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--border);vertical-align:top}
.map th{color:var(--dim);font-weight:500;font-size:12.5px;background:var(--card2)}
.map tr:last-child td{border-bottom:none}
.lv{font-size:11.5px;border-radius:5px;padding:1px 7px;background:var(--chip)}
.lv.secret{background:#ff5d6c26;color:var(--red)} .lv.personal{background:#f5a52426;color:var(--amber)} .lv.public{background:#2fd08a1f;color:var(--green)}
.scroll{overflow-x:auto}
.fbar{display:flex;flex-wrap:wrap;gap:10px;margin:4px 0 14px}
.fbar input{flex:1;min-width:220px;background:var(--card);border:1px solid var(--border);color:var(--fg);border-radius:10px;padding:9px 12px;font:inherit;font-size:14px;outline:none}
.fbar input:focus{border-color:var(--blue)}
.fbar button{background:var(--chip);border:0;color:var(--fg);border-radius:10px;padding:9px 12px;font:inherit;font-size:13px;cursor:pointer}
details.ft{background:var(--card);border:1px solid var(--border);border-radius:14px;margin-bottom:10px;overflow:hidden;scroll-margin-top:70px}
details.ft>summary{cursor:pointer;list-style:none;padding:13px 16px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
details.ft>summary::-webkit-details-marker{display:none}
details.ft>summary .n{font-family:var(--mono);font-weight:700}
details.ft>summary .z{color:var(--muted);font-size:13px}
details.ft>summary .cnt{margin-left:auto;color:var(--dim);font-size:12px}
details.ft>summary::after{content:"▸";color:var(--dim);transition:transform .15s}
details.ft[open]>summary::after{transform:rotate(90deg)}
.fp{padding:0 16px 12px;font-size:13.5px}
.fp a{color:var(--blue)}
table.fields{width:100%;font-size:13px}
.fields th,.fields td{text-align:left;padding:8px 12px;border-top:1px solid var(--border);vertical-align:top}
.fields th{color:var(--dim);font-weight:500;font-size:12px;background:var(--card2)}
.fields td:first-child{font-family:var(--mono);white-space:nowrap}
.fields td.ty{font-family:var(--mono);color:var(--muted);white-space:nowrap}
.fields td.cs{color:#c9c9d3;font-family:var(--mono);font-size:12px;min-width:220px}
.fields td.ds{color:var(--muted);min-width:220px}
.k{display:inline-block;font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:5px;margin-right:4px;font-family:var(--font)}
.k.pk{background:#f5a52426;color:var(--amber)} .k.fk{background:#4f8cff26;color:var(--blue)} .k.uq{background:#a78bfa26;color:var(--violet)}
.mig{font-size:11px;color:var(--dim);background:var(--chip);border-radius:5px;padding:1px 6px;white-space:nowrap}
.mig.new{color:var(--green);background:#2fd08a1f}
.idx{padding:10px 16px 14px;border-top:1px solid var(--border);font-size:12.5px;color:var(--muted)}
.idx div,.idx pre{font-family:var(--mono);font-size:12px;color:#b9b9c4;margin:3px 0 8px;white-space:pre-wrap}
.er{background:var(--card);border:1px solid var(--border);border-radius:20px;padding:16px}
.er svg{display:block;min-width:900px;width:100%;height:auto}
.er svg a:hover rect:first-child{fill:#22222a}
.legend{display:flex;flex-wrap:wrap;gap:16px;color:var(--muted);font-size:13px;padding:10px 6px 2px}
.legend i{display:inline-block;vertical-align:middle;margin-right:6px}
.ln{width:28px;height:0;border-top:2px solid #8b8b96} .ln.dash{border-top-style:dashed}
.hidden{display:none!important}
footer{color:var(--dim);font-size:12.5px;margin-top:48px}
@media (max-width:600px){h1{font-size:24px}.hero{padding:20px}.agg-t{margin-left:0}}
`;

const JS = `
const tabs=[...document.querySelectorAll(".tabs button")],panels=[...document.querySelectorAll("[data-panel]")];
function show(id,anchor){tabs.forEach(b=>b.classList.toggle("on",b.dataset.tab===id));panels.forEach(p=>p.hidden=p.dataset.panel!==id);
  if(anchor){const el=document.getElementById(anchor);if(el){if(el.tagName==="DETAILS")el.open=true;el.scrollIntoView({block:"start"});return;}}
  window.scrollTo({top:0});}
tabs.forEach(b=>b.onclick=()=>{show(b.dataset.tab);history.replaceState(null,"","#"+b.dataset.tab);});
document.addEventListener("click",e=>{const a=e.target.closest("[data-goto]");if(!a)return;e.preventDefault();
  const anchor=(a.getAttribute("href")||"").slice(1);show(a.dataset.goto,anchor);history.replaceState(null,"","#"+anchor);});
const h=location.hash.slice(1);
if(h){const p=panels.find(p=>p.dataset.panel===h);if(p)show(h);else{const el=document.getElementById(h);const host=el&&el.closest("[data-panel]");if(host)show(host.dataset.panel,h);}}
const boxes=[...document.querySelectorAll("details.ft")];
document.querySelectorAll("[data-all]").forEach(b=>b.onclick=()=>boxes.forEach(d=>d.open=b.dataset.all==="1"));
document.getElementById("fq").oninput=e=>{const q=e.target.value.trim().toLowerCase();
  boxes.forEach(d=>{let hit=0;d.querySelectorAll("tr[data-s]").forEach(r=>{const ok=!q||r.dataset.s.includes(q)||d.dataset.t.includes(q);r.classList.toggle("hidden",!ok);if(ok)hit++;});
  d.classList.toggle("hidden",!!q&&hit===0);if(q)d.open=hit>0;});};
`;
