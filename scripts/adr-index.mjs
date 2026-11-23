#!/usr/bin/env node
// adr-index.mjs — 从 ADR frontmatter 生成 docs/adr/README.md 的索引段（ADR-0333 §3）。
//
// 索引段夹在 `<!-- adr-index:start -->` / `<!-- adr-index:end -->` 之间，整段由本脚本写，不许手改：
//   现行（accepted / proposed）· 已取代（带继任者）· 已废弃 · 撞号（同号多份全列出）。
//
// 用法：
//   pnpm adr:index               重写索引段
//   pnpm adr:index --check       索引段与 frontmatter 不一致即红（进 arch:audit）
//   pnpm adr:index:self-test     红绿环（进 CI fixtures）
import fs from "node:fs";
import path from "node:path";

import { ADR_DIR, readAllAdrs } from "./adr-frontmatter.mjs";

const README = path.join(ADR_DIR, "README.md");
export const START = "<!-- adr-index:start -->";
export const END = "<!-- adr-index:end -->";

/** 标题去掉自带的编号前缀（`ADR-0001:` / `0285.`），索引行已经以文件名打头。 */
function cleanTitle(title) {
  return title.replace(/^(?:ADR-)?\d{4}\s*[.:：]\s*/, "").trim();
}

const link = (stem) => `[${stem}](./${stem}.md)`;

/** adrs：Map<stem, adr>（adr-frontmatter.mjs 的 parseAdr 结果）→ 索引段正文（不含首尾标记）。 */
export function renderIndex(adrs) {
  const all = [...adrs.values()]
    .filter((a) => a.meta && !a.errors?.length)
    .sort((a, b) => a.stem.localeCompare(b.stem));
  const line = (a, suffix = "") => `- ${link(a.stem)} — ${cleanTitle(a.title)}${suffix}`;
  const current = all.filter((a) => a.meta.status === "accepted" || a.meta.status === "proposed");
  const superseded = all.filter((a) => a.meta.status === "superseded");
  const deprecated = all.filter((a) => a.meta.status === "deprecated");

  const byNum = new Map();
  for (const a of all) byNum.set(a.num, [...(byNum.get(a.num) ?? []), a]);
  const collisions = [...byNum].filter(([, group]) => group.length > 1);

  const out = [
    "> 本段由 `pnpm adr:index` 从各 ADR 的 frontmatter 生成，不要手改；`pnpm adr:index --check` 在 `arch:audit` 里校验无漂移。",
    "",
    `### 现行（${current.length}）`,
    "",
    ...current.map((a) => {
      const tags = [];
      if (a.meta.status === "proposed") tags.push("proposed");
      if (a.meta.amended_by.length) tags.push(`被修订：${a.meta.amended_by.join("、")}`);
      return line(a, tags.length ? `（${tags.join("；")}）` : "");
    }),
    "",
    `### 已取代（${superseded.length}）`,
    "",
    ...(superseded.length
      ? superseded.map((a) =>
          line(
            a,
            a.meta.superseded_by.length ? ` → ${a.meta.superseded_by.map(link).join("、")}` : "",
          ),
        )
      : ["（无）"]),
    "",
    `### 已废弃（${deprecated.length}）`,
    "",
    ...(deprecated.length ? deprecated.map((a) => line(a)) : ["（无）"]),
    "",
    `### 撞号（${collisions.length} 组，历史遗留、不改号）`,
    "",
    "同号多份时裸写 `ADR-` 加号是歧义引用，引用一律写文件名（ADR-0333 §4）。",
    "",
    ...(collisions.length
      ? collisions.map(
          ([num, group]) => `- **${num}**：${group.map((a) => link(a.stem)).join(" · ")}`,
        )
      : ["（无）"]),
  ];
  return out.join("\n");
}

/** 把 README 全文里的索引段替换成新内容；缺标记返回 null。 */
export function replaceIndex(readme, body) {
  const s = readme.indexOf(START);
  const e = readme.indexOf(END);
  if (s === -1 || e === -1 || e < s) return null;
  return `${readme.slice(0, s + START.length)}\n\n${body}\n\n${readme.slice(e)}`;
}

function run() {
  const readme = fs.readFileSync(README, "utf8");
  const next = replaceIndex(readme, renderIndex(readAllAdrs()));
  if (next === null) {
    console.error(`❌ docs/adr/README.md 缺索引段标记 ${START} / ${END}`);
    process.exit(1);
  }
  if (process.argv.includes("--check")) {
    if (next !== readme) {
      console.error(
        "❌ docs/adr/README.md 的 ADR 索引段与 frontmatter 不一致：跑 `pnpm adr:index` 重新生成后提交。",
      );
      process.exit(1);
    }
    console.log("✅ ADR 索引段与 frontmatter 一致。");
    return;
  }
  if (next === readme) console.log("ADR 索引段已是最新。");
  else {
    fs.writeFileSync(README, next);
    console.log("已重写 docs/adr/README.md 的 ADR 索引段。");
  }
}

function selfTest() {
  const mk = (stem, title, meta) => [
    stem,
    {
      stem,
      num: stem.slice(0, 4),
      title,
      meta: {
        supersedes: [],
        amends: [],
        superseded_by: [],
        amended_by: [],
        codified_in: [],
        ...meta,
      },
    },
  ];
  const adrs = new Map([
    mk("0001-a", "ADR-0001: 甲", { status: "superseded", superseded_by: ["0003-c"] }),
    mk("0002-b", "0002. 乙", { status: "accepted", amended_by: ["0003-c"] }),
    mk("0002-bb", "乙乙", { status: "deprecated" }),
    mk("0003-c", "丙", { status: "proposed", supersedes: ["0001-a"], amends: ["0002-b"] }),
  ]);
  const body = renderIndex(adrs);
  const readme = `头\n${START}\n\n${body}\n\n${END}\n尾\n`;
  const cases = [
    ["已取代带继任者", body.includes("- [0001-a](./0001-a.md) — 甲 → [0003-c](./0003-c.md)")],
    [
      "现行行带被修订与 proposed 标记",
      body.includes("— 乙（被修订：0003-c）") && body.includes("— 丙（proposed）"),
    ],
    ["已废弃单列", /### 已废弃（1）\n\n- \[0002-bb\]/.test(body)],
    [
      "撞号同号全列出",
      body.includes("- **0002**：[0002-b](./0002-b.md) · [0002-bb](./0002-bb.md)"),
    ],
    ["生成物与自身一致", replaceIndex(readme, body) === readme],
    [
      "改一份 frontmatter 不重生成即漂移",
      replaceIndex(
        readme,
        renderIndex(new Map([...adrs, mk("0002-bb", "乙乙", { status: "accepted" })])),
      ) !== readme,
    ],
    ["缺标记返回 null", replaceIndex("无标记", body) === null],
  ];
  let failed = 0;
  for (const [name, ok] of cases) {
    if (!ok) failed++;
    console.log(`${ok ? "✓" : "✗"} ${name}`);
  }
  if (failed) {
    console.error(`\n❌ adr:index 红绿环 ${failed}/${cases.length} 项失败`);
    process.exit(1);
  }
  console.log(`\n✅ adr:index 红绿环 ${cases.length}/${cases.length} 项通过。`);
}

if (process.argv.includes("--self-test")) selfTest();
else run();
