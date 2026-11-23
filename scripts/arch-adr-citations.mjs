#!/usr/bin/env node
// arch-adr-citations.mjs — 校验代码 / 文档里的 ADR 引证没指向已死的决策，且新写的引证不歧义。
//
// 为什么需要它（N2，见 0080-repo-legibility-for-generic-code-review）：/code-review 基线实测坐实 reviewer
// **不会去核 ADR 原文**，它读文件头自称的 ADR 引证并据此压制 smell。本仓写法又是「编号 + 理由并存」，
// 所以引证过期时，**跟着过期的不只是编号，还有旁边那段自称的理由**——一处指向已被推翻的 ADR 的注释，
// 等于让 reviewer 拿一份过期决策放行代码。这道探针把「引了过期 ADR」这一可机械化的类别从 reviewer 手里接过来。
//
// 两条规则：
//   1. 引证时效（扫全树，排除 docs/adr 与 .scratch）：引 `status: superseded` / `deprecated` 的 ADR 即红。
//      死活只读 frontmatter（ADR-0333 §3，经 adr-frontmatter.mjs），不再从正文措辞猜「整份 / 部分」。
//      `amends` 只是修订某节，被修订的 ADR 仍是 accepted，引它合法。
//      引证形态：`ADR-` 加四位号，或文件名 `NNNN-slug`。撞号的裸号只在同号各份全死时才判红（否则指谁不确定）。
//   2. 撞号裸引（只看相对基准的新增行）：对撞号（同号多份）裸写 `ADR-` 加号、同一行又没写出该号任一份的文件名
//      即红——要求写文件名（ADR-0333 §4）。存量裸引用不追溯。基准取法见 adr-frontmatter.mjs 的 resolveBase。
//
// ⚠️ 职责收窄：守不住「新 ADR 该进活文档却没进」（那归 adr-immutable 的 codified_in 校验），
// 也守不住「凭空捏造一个不存在的 ADR 编号」（需语义核验）。
//
// 本文件是「引证探针」自身，注释与样本里刻意不直接写具体的已死 ADR 号或撞号裸引，样本都从 frontmatter 现算。
//
// 用法：
//   node scripts/arch-adr-citations.mjs              # 扫真实工作树 + 改动行，有违规则非零退出
//   node scripts/arch-adr-citations.mjs --self-test  # fixture 红绿环（进 CI）
import fs from "node:fs";
import path from "node:path";

import { git, isDead, readAllAdrs, resolveBase, ROOT } from "./adr-frontmatter.mjs";

// 引证 token：四位号。尾部 `(?!\d)` 防五位数误配；不设首部 `\b`——引证可能紧跟词字符（如字符串里的转义 `\n`）。
const TOKEN_RE = /ADR-(\d{4})(?!\d)/g;

/** 扫描排除：ADR 之间合法互引已死决策；.scratch 是规划历史。 */
const EXCLUDED_PREFIXES = ["docs/adr/", ".scratch/"];
/** 撞号裸引只排除 .scratch：新 ADR 也该写文件名。 */
const BARE_EXCLUDED_PREFIXES = [".scratch/"];

/**
 * 从 ADR 集合建索引。
 * @param {Map<string, {stem:string,num:string,meta:object|null}>} adrs
 */
export function buildIndex(adrs) {
  const byNum = new Map();
  for (const a of adrs.values()) byNum.set(a.num, [...(byNum.get(a.num) ?? []), a]);
  const deadStems = new Set([...adrs.values()].filter(isDead).map((a) => a.stem));
  /** 号已死 = 该号下每一份都死（撞号且有活的 → 裸号指谁不确定，不判）。 */
  const deadNums = new Set([...byNum].filter(([, g]) => g.every(isDead)).map(([n]) => n));
  const collisions = new Map(
    [...byNum].filter(([, g]) => g.length > 1).map(([n, g]) => [n, g.map((a) => a.stem)]),
  );
  /** 顺 superseded_by 走到第一个活的继任者；deprecated / 无继任者 → null。 */
  const liveSuccessor = (stem) => {
    const seen = new Set();
    let cur = adrs.get(stem);
    while (cur && isDead(cur) && !seen.has(cur.stem)) {
      seen.add(cur.stem);
      const next = cur.meta?.superseded_by?.[0];
      if (!next) return null;
      cur = adrs.get(next);
    }
    return cur && !isDead(cur) ? cur.stem : null;
  };
  // 文件名引证：只匹配已死 ADR 的完整 stem，前后不接 slug 字符。
  const stemRe = deadStems.size
    ? new RegExp(
        `(?<![a-z0-9-])(${[...deadStems].map((s) => s.replace(/-/g, "\\-")).join("|")})(?![a-z0-9-])`,
        "g",
      )
    : null;
  return { adrs, byNum, deadStems, deadNums, collisions, liveSuccessor, stemRe };
}

/** 一段文本里指向已死 ADR 的引证 → [{ lineNo, token, dead: stem[], live: stem|null }]。 */
export function findStaleCitations(text, index) {
  const hits = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const seenStems = new Set();
    if (index.stemRe) {
      for (const m of line.matchAll(index.stemRe)) {
        seenStems.add(m[1]);
        hits.push({ lineNo: i + 1, token: m[1], dead: [m[1]], live: index.liveSuccessor(m[1]) });
      }
    }
    for (const m of line.matchAll(TOKEN_RE)) {
      const num = m[1];
      if (!index.deadNums.has(num)) continue;
      const group = index.byNum.get(num).map((a) => a.stem);
      if (group.some((s) => seenStems.has(s))) continue; // 同行已按文件名报过
      hits.push({ lineNo: i + 1, token: m[0], dead: group, live: index.liveSuccessor(group[0]) });
    }
  }
  return hits;
}

/** `git diff --unified=0` 输出 → 新增行 [{ file, lineNo, text }]。 */
export function parseAddedLines(diff) {
  const out = [];
  let file = null;
  let lineNo = 0;
  let inHeader = false; // `+++` 只在 `diff --git` 之后、首个 hunk 之前才是文件头；hunk 内的 `+++` 是以 `++` 开头的新增行
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      inHeader = true;
      file = null;
      continue;
    }
    if (inHeader && line.startsWith("+++ ")) {
      file = line === "+++ /dev/null" ? null : line.replace(/^\+\+\+ "?b\//, "").replace(/"$/, "");
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      inHeader = false;
      lineNo = Number(hunk[1]);
      continue;
    }
    if (!file || inHeader) continue;
    if (line.startsWith("+")) {
      out.push({ file, lineNo, text: line.slice(1) });
      lineNo++;
    } else if (line.startsWith(" ")) {
      lineNo++;
    }
  }
  return out;
}

/** 新增行里对撞号的裸引 → [{ file, lineNo, token, candidates }]。 */
export function findBareCollisionCitations(addedLines, index) {
  const hits = [];
  for (const { file, lineNo, text } of addedLines) {
    if (BARE_EXCLUDED_PREFIXES.some((p) => file.startsWith(p))) continue;
    for (const m of text.matchAll(TOKEN_RE)) {
      const candidates = index.collisions.get(m[1]);
      if (!candidates) continue;
      if (candidates.some((stem) => text.includes(stem))) continue; // 同一行写出了文件名，不歧义
      hits.push({ file, lineNo, token: m[0], candidates });
    }
  }
  return hits;
}

/** `git grep -l` 的文件列表；无命中时 git grep exit 1，按空集处理。 */
function gitGrepFiles(args) {
  try {
    return git(["grep", "-l", ...args])
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * 扫真实工作树：git-tracked 文件里可能命中 findStaleCitations 的。
 * 候选 = 含 `ADR-NNNN` 记号的 ∪ 含某个已死 ADR 文件名 stem 的（-F 定长匹配）。
 * 不用 `[0-9]{4}-[a-z0-9]+-` 这类宽模式：它命中所有日期（2026-11-18-…），候选翻几倍、结果不变。
 */
function scanWorkTree(index) {
  const candidates = new Set(gitGrepFiles(["-E", "-e", "ADR-[0-9]{4}"]));
  if (index.deadStems.size > 0) {
    const stemArgs = [...index.deadStems].flatMap((stem) => ["-e", stem]);
    for (const rel of gitGrepFiles(["-F", ...stemArgs])) candidates.add(rel);
  }
  const violations = [];
  for (const rel of [...candidates].sort()) {
    if (EXCLUDED_PREFIXES.some((p) => rel.startsWith(p))) continue;
    let text;
    try {
      text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    } catch {
      continue; // 已跟踪但工作树里删了
    }
    for (const h of findStaleCitations(text, index)) violations.push({ file: rel, ...h });
  }
  return violations;
}

function runScan() {
  const index = buildIndex(readAllAdrs());
  const stale = scanWorkTree(index);

  let base;
  try {
    base = resolveBase();
  } catch (e) {
    console.error(`❌ ${e.message}`);
    process.exit(1);
  }
  const added = base
    ? parseAddedLines(
        git(["diff", "--unified=0", "--no-color", "--no-ext-diff", base.sha, "--", "."]),
      )
    : [];
  const bare = findBareCollisionCitations(added, index);

  console.log(
    `已死 ADR（frontmatter status: superseded / deprecated）：${[...index.deadStems].map((s) => s.slice(0, 4)).join("、") || "（无）"}`,
  );
  console.log(
    base
      ? `撞号裸引基准：${base.label} = ${base.sha.slice(0, 10)}（${added.length} 行新增）`
      : "撞号裸引：无基准，跳过",
  );

  let red = false;
  if (stale.length > 0) {
    red = true;
    console.error(`\n❌ ${stale.length} 处引证指向已死的 ADR：\n`);
    for (const v of stale) {
      const to = v.live ? `应改引健在的 ${v.live}` : "无健在继任者，删掉或改引现行活文档";
      console.error(
        `  ${v.file}:${v.lineNo}  引 ${v.token}（${v.dead.join(" / ")} 已 superseded / deprecated）→ ${to}`,
      );
    }
    console.error(
      "\n过期的不只编号还有旁边的理由。逐处判定：结论在健在 ADR 下仍成立 → 改引 + 按新措辞校对理由；" +
        "已不成立 → 是真 bug，另立票。别只 sed 换编号。",
    );
  }
  if (bare.length > 0) {
    red = true;
    console.error(`\n❌ ${bare.length} 处新增行对撞号裸写编号（ADR-0333 §4：引用写文件名）：\n`);
    for (const v of bare) {
      console.error(
        `  ${v.file}:${v.lineNo}  ${v.token} 有 ${v.candidates.length} 份：${v.candidates.join(" / ")}`,
      );
    }
  }
  if (red) process.exit(1);
  console.log("\n✅ ADR 引证 OK：零处指向已死 ADR，新增行无撞号裸引。");
}

// ── 红绿环（--self-test）──────────────────────────────────────────────────
function runSelfTest() {
  const real = readAllAdrs();
  const index = buildIndex(real);
  const checks = [];
  const record = (label, ok, detail) => checks.push({ label, ok, detail });
  const stale = (text) => findStaleCitations(text, index);

  // 样本从真实 frontmatter 现算，规则失活（如 status 读不到）时这里会红。
  const all = [...real.values()].filter((a) => a.meta && !a.errors.length);
  const superseded = all.find(
    (a) =>
      a.meta.status === "superseded" &&
      index.deadNums.has(a.num) &&
      index.byNum.get(a.num).length === 1,
  );
  const twoHop = all.find(
    (a) =>
      a.meta.status === "superseded" &&
      real.get(a.meta.superseded_by[0])?.meta.status === "superseded",
  );
  const amended = all.find(
    (a) =>
      a.meta.status === "accepted" && a.meta.amended_by.length > 0 && !index.collisions.has(a.num),
  );
  const [collidedNum, collidedStems] = [...index.collisions][0] ?? [];

  record(
    "真实 ADR 里有可用样本（superseded / amended / 撞号）",
    Boolean(superseded && amended && collidedNum),
    "样本缺失",
  );
  if (superseded) {
    record(
      `引 superseded 的 ADR-${superseded.num} 红`,
      stale(`// 见 ADR-${superseded.num} 的约定\n`).length === 1,
      "未抓到",
    );
    record(
      `按文件名引 superseded 的 ${superseded.stem} 红`,
      stale(`见 [说明](docs/adr/${superseded.stem}.md)\n`).length === 1,
      "文件名引证未抓到",
    );
    record(
      `同一行「编号 + 文件名」只报一次`,
      stale(`[ADR-${superseded.num}](./${superseded.stem}.md)\n`).length === 1,
      "重复报",
    );
  }
  if (twoHop) {
    const hit = stale(`// ADR-${twoHop.num}\n`)[0];
    const expected = index.liveSuccessor(twoHop.stem);
    record(
      `两跳链 ${twoHop.stem.slice(0, 4)} 解析到最终健在继任者`,
      hit && hit.live === expected && expected && !index.deadStems.has(expected),
      hit ? `解析到 ${hit.live}` : "未抓到",
    );
  }
  if (amended) {
    record(
      `引被修订（amended）但仍 accepted 的 ADR-${amended.num} 绿`,
      stale(`// 见 ADR-${amended.num}\n`).length === 0,
      "把 amends 当成死亡",
    );
  }

  // deprecated 与「撞号里有活的」：用合成 ADR 集合测，不依赖真实树里恰好有这种样本。
  const mk = (stem, status, superseded_by = []) => [
    stem,
    {
      stem,
      num: stem.slice(0, 4),
      meta: { status, superseded_by, amended_by: [], supersedes: [], amends: [] },
    },
  ];
  const synthetic = buildIndex(
    new Map([
      mk("9001-old", "deprecated"),
      mk("9002-dup-a", "superseded", ["9003-live"]),
      mk("9002-dup-b", "accepted"),
      mk("9003-live", "accepted"),
    ]),
  );
  record("引 deprecated 红", findStaleCitations("ADR-9001\n", synthetic).length === 1, "未抓到");
  record(
    "撞号裸号有一份活着 → 指谁不确定，不判死",
    findStaleCitations("ADR-9002\n", synthetic).length === 0,
    "误判",
  );
  record(
    "撞号按文件名引死的那份 → 红",
    findStaleCitations("见 9002-dup-a\n", synthetic).length === 1,
    "未抓到",
  );
  record(
    "文件名前缀相同但 slug 更长不误配",
    findStaleCitations("见 9002-dup-a-extended\n", synthetic).length === 0,
    "误配",
  );

  // 撞号裸引：只看新增行。
  if (collidedNum) {
    const bareToken = `ADR-${collidedNum}`;
    const diff = [
      "diff --git a/src/x.ts b/src/x.ts",
      "--- a/src/x.ts",
      "+++ b/src/x.ts",
      "@@ -10,0 +11,4 @@",
      `+// 走 ${bareToken} 的约定`,
      `+// 走 [${bareToken}](docs/adr/${collidedStems[0]}.md) 的约定`,
      `+// 走 ${collidedStems[1]} 的约定`,
      "+++ 以 ++ 开头的新增行不是文件头",
      "@@ -40 +44 @@",
      ` // 存量：${bareToken} 不追溯`,
      "diff --git a/.scratch/p.md b/.scratch/p.md",
      "--- a/.scratch/p.md",
      "+++ b/.scratch/p.md",
      "@@ -0,0 +1 @@",
      `+规划草稿里的 ${bareToken}`,
    ].join("\n");
    const added = parseAddedLines(diff);
    const hits = findBareCollisionCitations(added, index);
    record(
      `新增行裸写 ${bareToken} 红`,
      hits.length === 1 && hits[0].file === "src/x.ts" && hits[0].lineNo === 11,
      JSON.stringify(hits),
    );
    record(
      "新增行写了文件名绿",
      !hits.some((h) => h.lineNo === 12 || h.lineNo === 13),
      "写了文件名仍报",
    );
    record(
      "存量（diff 上下文行）裸引用绿",
      !added.some((l) => l.text.includes("不追溯")) && !hits.some((h) => h.lineNo === 44),
      "上下文行被当成新增",
    );
    record(
      "非撞号的裸号绿",
      findBareCollisionCitations([{ file: "a.ts", lineNo: 1, text: "ADR-0333" }], index).length ===
        0,
      "误报",
    );
  }

  for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);
  const failures = checks.filter((c) => !c.ok);
  if (failures.length > 0) {
    console.error(`\n❌ ADR 引证探针捕获率异常（${failures.length}/${checks.length} 项失败）：\n`);
    for (const f of failures) console.error(`  ${f.label} — ${f.detail}`);
    console.error(
      "\n探针「指着东西」不等于「咬得动」。规则逻辑改动后必须让本自测重新变绿，否则护栏是哑的。\n",
    );
    process.exit(1);
  }
  console.log(`\n✅ ADR 引证探针捕获率 OK：${checks.length}/${checks.length} 项。`);
}

if (process.argv.includes("--self-test")) runSelfTest();
else runScan();
