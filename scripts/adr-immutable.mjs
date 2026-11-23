#!/usr/bin/env node
// adr-immutable.mjs — ADR 合入后正文不可改闸 + frontmatter 关系闸（ADR-0333 §1 / §2）。
//
// 拿「基准」与「当前工作树」两点比较（合法改动只碰 frontmatter，CI 用两点即可、浅克隆够用；本地缺省基准才取 merge-base）：
//   1. 当前每份 ADR 都有合法 frontmatter（字段形状见 adr-frontmatter.mjs）。
//   2. 基准上存在的 ADR：剥掉 frontmatter 后正文须逐字节相同；基准上 `status: proposed` 的豁免。
//      基准上存在、当前不存在（删除 / 改名）即红。
//   3. 关系双向一致：A.supersedes ∋ B ⇔ B.superseded_by ∋ A，且 B.status = superseded；amends / amended_by 同理。
//   4. 编号 ≥ 0333 且 accepted 的 ADR：codified_in 非空，所列文件存在且正文引用了本 ADR
//      （`ADR-NNNN` 或文件名 `NNNN-slug`）。
//
// 基准的取法（--base / ADR_BASE / 缺省 merge-base）见 adr-frontmatter.mjs 的 resolveBase。
//
// 用法：
//   node scripts/adr-immutable.mjs [--base <ref>]
//   node scripts/adr-immutable.mjs --self-test     红绿环（进 CI fixtures）
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import {
  ADR_DIR_REL,
  ADR_FILE_RE,
  git,
  listAdrNames,
  parseAdr,
  resolveBase,
  ROOT,
  splitFrontmatter,
} from "./adr-frontmatter.mjs";

/** 0333 起 accepted ADR 必须写 codified_in（ADR-0333 §1）。 */
const CODIFIED_FROM = 333;

const PAIRS = [
  ["supersedes", "superseded_by"],
  ["amends", "amended_by"],
];

/**
 * 纯函数核心：基准与当前两组 ADR 文本 → 违规列表。
 * @param {object} p
 * @param {Map<string,string>|null} p.base  基准上的 ADR：文件名 → 全文；null = 不比正文（基准不可用）
 * @param {Map<string,string>} p.head       当前的 ADR：文件名 → 全文
 * @param {(rel: string) => string|null} p.readFile  读仓库相对路径，不存在返回 null（codified_in 校验用）
 */
export function checkAdrs({ base, head, readFile }) {
  const errors = [];
  const adrs = new Map();
  for (const [name, text] of head) {
    const adr = parseAdr(name, text);
    adrs.set(adr.stem, adr);
    for (const e of adr.errors) errors.push(`${name}：${e}`);
  }

  if (base) {
    for (const [name, baseText] of base) {
      const headText = head.get(name);
      if (headText === undefined) {
        errors.push(
          `${name}：基准上存在、当前已删除或改名（ADR-0333 §2：不许改名、不许删除；作废写 status: superseded / deprecated）`,
        );
        continue;
      }
      const baseSplit = splitFrontmatter(baseText);
      const baseStatus = baseSplit.yaml === null ? null : parseAdr(name, baseText).meta?.status;
      if (baseStatus === "proposed") continue;
      if (baseSplit.body !== splitFrontmatter(headText).body) {
        errors.push(
          `${name}：正文被改（ADR-0333 §2：合入后正文逐字节冻结，只有 frontmatter 可改）。` +
            "推翻或修订写新 ADR，再改本文 frontmatter 的 superseded_by / amended_by。",
        );
      }
    }
  }

  for (const [stem, adr] of adrs) {
    if (!adr.meta) continue;
    for (const [forward, backward] of PAIRS) {
      for (const target of adr.meta[forward] ?? []) {
        const other = adrs.get(target);
        if (!other?.meta) {
          errors.push(`${adr.name}：${forward} 指向不存在的 ADR ${target}`);
          continue;
        }
        if (!(other.meta[backward] ?? []).includes(stem)) {
          errors.push(
            `${adr.name}：${forward} 含 ${target}，但 ${target} 的 ${backward} 没有 ${stem}（双向一致）`,
          );
        }
        if (forward === "supersedes" && other.meta.status !== "superseded") {
          errors.push(
            `${adr.name}：supersedes 含 ${target}，但 ${target} 的 status 是 ${other.meta.status}（须为 superseded）`,
          );
        }
      }
      for (const source of adr.meta[backward] ?? []) {
        const other = adrs.get(source);
        if (!other?.meta) {
          errors.push(`${adr.name}：${backward} 指向不存在的 ADR ${source}`);
          continue;
        }
        if (!(other.meta[forward] ?? []).includes(stem)) {
          errors.push(
            `${adr.name}：${backward} 含 ${source}，但 ${source} 的 ${forward} 没有 ${stem}（双向一致）`,
          );
        }
      }
    }

    if (Number(adr.num) >= CODIFIED_FROM && adr.meta.status === "accepted") {
      const codified = adr.meta.codified_in ?? [];
      if (codified.length === 0) {
        errors.push(
          `${adr.name}：编号 ≥ ${String(CODIFIED_FROM).padStart(4, "0")} 的 accepted ADR 须写 codified_in（现行规则落在哪些活文档，ADR-0333 §1）`,
        );
      }
      for (const rel of codified) {
        const content = readFile(rel);
        if (content === null) {
          errors.push(`${adr.name}：codified_in 所列文件不存在：${rel}`);
        } else if (!content.includes(`ADR-${adr.num}`) && !content.includes(adr.stem)) {
          errors.push(
            `${adr.name}：codified_in 所列 ${rel} 没有引用本 ADR（写 ADR-${adr.num} 或 ${adr.stem}）`,
          );
        }
      }
    }
  }
  return errors;
}

// ── 真实仓库 ────────────────────────────────────────────────────────────────

/** 基准提交上的全部 ADR：文件名 → 全文（一次 cat-file --batch 读完）。 */
function readBaseAdrs(sha) {
  const names = git(["ls-tree", "--name-only", sha, `${ADR_DIR_REL}/`])
    .split("\n")
    .map((p) => path.basename(p))
    .filter((n) => ADR_FILE_RE.test(n));
  const input = names.map((n) => `${sha}:${ADR_DIR_REL}/${n}`).join("\n") + "\n";
  const out = execFileSync("git", ["cat-file", "--batch"], {
    cwd: ROOT,
    input,
    maxBuffer: 256 * 1024 * 1024,
  });
  const map = new Map();
  let pos = 0;
  for (const name of names) {
    const nl = out.indexOf(10, pos);
    const header = out.subarray(pos, nl).toString("utf8");
    const size = Number(header.split(" ")[2]);
    map.set(name, out.subarray(nl + 1, nl + 1 + size).toString("utf8"));
    pos = nl + 1 + size + 1;
  }
  return map;
}

function readRepoFile(rel) {
  try {
    return fs.readFileSync(path.join(ROOT, rel), "utf8");
  } catch {
    return null;
  }
}

function runCheck() {
  const head = new Map(
    listAdrNames().map((n) => [n, fs.readFileSync(path.join(ROOT, ADR_DIR_REL, n), "utf8")]),
  );
  let base;
  try {
    base = resolveBase();
  } catch (e) {
    console.error(`❌ ${e.message}`);
    process.exit(1);
  }
  const errors = checkAdrs({
    base: base ? readBaseAdrs(base.sha) : null,
    head,
    readFile: readRepoFile,
  });
  const baseLabel = base
    ? `${base.label} = ${base.sha.slice(0, 10)}`
    : "无（只校验 frontmatter 与关系）";
  if (errors.length > 0) {
    console.error(`❌ ADR 不可改闸：${errors.length} 处违规（基准 ${baseLabel}）\n`);
    for (const e of errors) console.error(`  ${e}`);
    console.error("\n规则见 docs/adr/README.md「编号约定」与 ADR-0333 §2。");
    process.exit(1);
  }
  console.log(
    `✅ ADR 不可改闸：${head.size} 份 frontmatter 合法、关系双向一致，正文对基准 ${baseLabel} 无改动。`,
  );
}

// ── 红绿环 ──────────────────────────────────────────────────────────────────

function runSelfTest() {
  const fm = (meta) =>
    [
      "---",
      `status: ${meta.status ?? "accepted"}`,
      `date: ${meta.date ?? "2026-01-01"}`,
      ...["supersedes", "amends", "superseded_by", "amended_by", "codified_in"].map((k) =>
        meta[k]?.length ? `${k}:\n${meta[k].map((v) => `  - ${v}`).join("\n")}` : `${k}: []`,
      ),
      "---",
      "",
    ].join("\n");
  const adr = (meta, body = "# 标题\n\n正文。\n") => `${fm(meta)}\n${body}`;
  const A = "0001-alpha";
  const B = "0002-beta";
  const N = "0400-new-rule";
  const files = { "docs/living.md": `现行规则（ADR-0400）。\n`, "docs/other.md": "无关。\n" };
  const readFile = (rel) => files[rel] ?? null;
  const baseline = new Map([
    [`${A}.md`, adr({})],
    [`${B}.md`, adr({})],
  ]);

  const cases = [
    { name: "未改动绿", base: baseline, head: baseline, red: false },
    {
      name: "改正文红",
      base: baseline,
      head: new Map([...baseline, [`${A}.md`, adr({}, "# 标题\n\n改过的正文。\n")]]),
      red: /正文被改/,
    },
    {
      name: "改 frontmatter 绿（正文不动）",
      base: baseline,
      head: new Map([...baseline, [`${A}.md`, adr({ status: "deprecated" })]]),
      red: false,
    },
    {
      name: "基准无 frontmatter、补上 frontmatter 且正文不动绿（存量补齐）",
      base: new Map([[`${A}.md`, "# 标题\n\n正文。\n"]]),
      head: new Map([[`${A}.md`, adr({})]]),
      red: false,
    },
    {
      name: "proposed 改正文绿",
      base: new Map([[`${A}.md`, adr({ status: "proposed" })]]),
      head: new Map([[`${A}.md`, adr({ status: "proposed" }, "# 标题\n\n改了。\n")]]),
      red: false,
    },
    {
      name: "accepted 后再改正文红（proposed 豁免只看基准）",
      base: new Map([[`${A}.md`, adr({ status: "accepted" })]]),
      head: new Map([[`${A}.md`, adr({ status: "proposed" }, "# 标题\n\n改了。\n")]]),
      red: /正文被改/,
    },
    {
      name: "删文件红",
      base: baseline,
      head: new Map([[`${A}.md`, adr({})]]),
      red: /已删除或改名/,
    },
    {
      name: "改名红",
      base: baseline,
      head: new Map([
        [`${A}.md`, adr({})],
        ["0002-beta-renamed.md", adr({})],
      ]),
      red: /0002-beta\.md：基准上存在、当前已删除或改名/,
    },
    {
      name: "单向 supersedes 红",
      base: null,
      head: new Map([
        [`${A}.md`, adr({ status: "superseded" })],
        [`${B}.md`, adr({ supersedes: [A] })],
      ]),
      red: /双向一致/,
    },
    {
      name: "supersedes 但对方 status 不是 superseded 红",
      base: null,
      head: new Map([
        [`${A}.md`, adr({ superseded_by: [B] })],
        [`${B}.md`, adr({ supersedes: [A] })],
      ]),
      red: /须为 superseded/,
    },
    {
      name: "单向 amended_by 红",
      base: null,
      head: new Map([
        [`${A}.md`, adr({ amended_by: [B] })],
        [`${B}.md`, adr({})],
      ]),
      red: /双向一致/,
    },
    {
      name: "双向一致的 supersedes + amends 绿",
      base: null,
      head: new Map([
        [`${A}.md`, adr({ status: "superseded", superseded_by: [B], amended_by: [B] })],
        [`${B}.md`, adr({ supersedes: [A], amends: [A] })],
      ]),
      red: false,
    },
    {
      name: "新 ADR 缺 frontmatter 红",
      base: null,
      head: new Map([[`${A}.md`, "# 标题\n\n正文。\n"]]),
      red: /缺 frontmatter/,
    },
    {
      name: "≥0333 缺 codified_in 红",
      base: null,
      head: new Map([[`${N}.md`, adr({})]]),
      red: /须写 codified_in/,
    },
    {
      name: "codified_in 文件不引本 ADR 红",
      base: null,
      head: new Map([[`${N}.md`, adr({ codified_in: ["docs/other.md"] })]]),
      red: /没有引用本 ADR/,
    },
    {
      name: "codified_in 文件不存在红",
      base: null,
      head: new Map([[`${N}.md`, adr({ codified_in: ["docs/missing.md"] })]]),
      red: /文件不存在/,
    },
    {
      name: "codified_in 文件引了本 ADR 绿",
      base: null,
      head: new Map([[`${N}.md`, adr({ codified_in: ["docs/living.md"] })]]),
      red: false,
    },
    {
      name: "≥0333 的 proposed 不要求 codified_in",
      base: null,
      head: new Map([[`${N}.md`, adr({ status: "proposed" })]]),
      red: false,
    },
  ];

  let failed = 0;
  for (const c of cases) {
    const errors = checkAdrs({ base: c.base, head: c.head, readFile });
    const ok = c.red ? errors.some((e) => c.red.test(e)) : errors.length === 0;
    if (!ok) failed++;
    console.log(`${ok ? "✓" : "✗"} ${c.name}${ok ? "" : ` — 实得 ${JSON.stringify(errors)}`}`);
  }
  if (failed > 0) {
    console.error(
      `\n❌ ADR 不可改闸红绿环 ${failed}/${cases.length} 项失败：闸「指着东西」不等于「咬得动」。`,
    );
    process.exit(1);
  }
  console.log(`\n✅ ADR 不可改闸红绿环 ${cases.length}/${cases.length} 项通过。`);
}

if (process.argv.includes("--self-test")) runSelfTest();
else runCheck();
