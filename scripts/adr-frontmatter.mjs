// adr-frontmatter.mjs — ADR frontmatter 的唯一解析 / 校验 / 序列化入口（ADR-0333 §2）。
//
// adr-immutable / adr-index / arch-adr-citations 只从这里读 ADR 元数据，不各自解析正文措辞。
//
// 格式是 YAML 的一个严格子集（只有标量与字符串列表），故自带小解析器、不引 yaml 依赖：
//   ---
//   status: accepted        # proposed | accepted | superseded | deprecated
//   date: 2026-11-18
//   supersedes: []          # 本文整份取代的 ADR 文件名（不带 .md）
//   amends:                 # 本文修订其某节的 ADR 文件名
//     - 0308-ci-owns-quality-gates-local-keeps-irreversible-checks
//   superseded_by: []
//   amended_by: []
//   codified_in: []         # 现行规则落在哪些活文档（仓库相对路径）
//   ---
//
// 「正文」= frontmatter 之后的全部文本（紧跟的一个空行算分隔，不算正文）。不可改闸比的就是它。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ADR_DIR = path.join(ROOT, "docs/adr");
export const ADR_DIR_REL = "docs/adr";

/** ADR 文件名：四位号 + kebab slug。README.md / TEMPLATE.md 不匹配，各闸自然跳过。 */
export const ADR_FILE_RE = /^(\d{4})-([a-z0-9][a-z0-9-]*)\.md$/;
/** frontmatter 里引用别的 ADR 的写法：文件名去掉 .md。 */
export const ADR_STEM_RE = /^\d{4}-[a-z0-9][a-z0-9-]*$/;

export const STATUSES = ["proposed", "accepted", "superseded", "deprecated"];
export const RELATION_KEYS = ["supersedes", "amends", "superseded_by", "amended_by"];
export const LIST_KEYS = [...RELATION_KEYS, "codified_in"];
/** 序列化顺序 = ADR-0333 §2 的模板顺序。 */
export const KEYS = [
  "status",
  "date",
  "supersedes",
  "amends",
  "superseded_by",
  "amended_by",
  "codified_in",
];

const FRONTMATTER_RE = /^---\n([\s\S]*?\n)?---\n\n?/;

/** 拆 frontmatter 与正文。无 frontmatter → yaml 为 null，正文 = 全文。 */
export function splitFrontmatter(text) {
  const m = FRONTMATTER_RE.exec(text);
  if (!m) return { yaml: null, body: text };
  return { yaml: m[1] ?? "", body: text.slice(m[0].length) };
}

/** 去掉值尾部的 ` # 注释`（只认前面有空白的 #，避免误伤值里的 #）。 */
function stripComment(value) {
  const i = value.search(/\s#/);
  return (i === -1 ? value : value.slice(0, i)).trim();
}

function unquote(value) {
  const m = /^(["'])(.*)\1$/.exec(value);
  return m ? m[2] : value;
}

/** 解析严格子集 YAML。返回 { meta, errors }；errors 非空时 meta 只含已解析出的键。 */
export function parseFrontmatter(yaml) {
  const meta = {};
  const errors = [];
  let listKey = null;
  const lines = yaml.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "" || /^\s*#/.test(line)) continue;
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item) {
      if (!listKey) {
        errors.push(`第 ${i + 1} 行：列表项不属于任何列表键`);
        continue;
      }
      meta[listKey].push(unquote(stripComment(item[1])));
      continue;
    }
    const kv = /^([a-z_]+):(.*)$/.exec(line);
    if (!kv) {
      errors.push(`第 ${i + 1} 行无法解析：${line}`);
      listKey = null;
      continue;
    }
    const [, key, rawValue] = kv;
    if (key in meta) errors.push(`键 ${key} 重复`);
    const value = stripComment(rawValue);
    listKey = null;
    if (value === "") {
      meta[key] = [];
      listKey = key;
    } else if (value.startsWith("[")) {
      if (!value.endsWith("]")) {
        errors.push(`键 ${key} 的行内列表未闭合`);
        meta[key] = [];
        continue;
      }
      const inner = value.slice(1, -1).trim();
      meta[key] = inner === "" ? [] : inner.split(",").map((s) => unquote(s.trim()));
    } else {
      meta[key] = unquote(value);
    }
  }
  return { meta, errors };
}

/** 校验字段形状（不查跨文件关系，那归 adr-immutable）。返回错误列表。 */
export function validateMeta(meta) {
  const errors = [];
  for (const key of Object.keys(meta)) {
    if (!KEYS.includes(key)) errors.push(`未知键 ${key}（只允许 ${KEYS.join(" / ")}）`);
  }
  for (const key of KEYS) {
    if (!(key in meta)) errors.push(`缺键 ${key}`);
  }
  if ("status" in meta && !STATUSES.includes(meta.status)) {
    errors.push(`status 须为 ${STATUSES.join(" | ")}，实为 ${JSON.stringify(meta.status)}`);
  }
  if ("date" in meta && !(typeof meta.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(meta.date))) {
    errors.push(`date 须为 YYYY-MM-DD，实为 ${JSON.stringify(meta.date)}`);
  }
  for (const key of LIST_KEYS) {
    if (!(key in meta)) continue;
    if (!Array.isArray(meta[key])) {
      errors.push(`${key} 须为列表`);
      continue;
    }
    if (new Set(meta[key]).size !== meta[key].length) errors.push(`${key} 有重复项`);
  }
  for (const key of RELATION_KEYS) {
    if (!Array.isArray(meta[key])) continue;
    for (const v of meta[key]) {
      if (!ADR_STEM_RE.test(v)) errors.push(`${key} 的项须是 ADR 文件名（不带 .md）：${v}`);
    }
  }
  if (Array.isArray(meta.codified_in)) {
    for (const v of meta.codified_in) {
      if (v.startsWith("/") || v.includes("..")) errors.push(`codified_in 须是仓库相对路径：${v}`);
    }
  }
  return errors;
}

/** 规范序列化（含首尾 `---` 行，不含其后的空行）。 */
export function serializeFrontmatter(meta) {
  const out = ["---"];
  for (const key of KEYS) {
    const v = meta[key];
    if (Array.isArray(v)) {
      if (v.length === 0) out.push(`${key}: []`);
      else out.push(`${key}:`, ...v.map((x) => `  - ${x}`));
    } else {
      out.push(`${key}: ${v}`);
    }
  }
  out.push("---");
  return `${out.join("\n")}\n`;
}

/**
 * 从文件名 + 全文解析一份 ADR。
 * 返回 { name, stem, num, slug, title, meta, body, hasFrontmatter, errors }。
 */
export function parseAdr(name, text) {
  const m = ADR_FILE_RE.exec(name);
  if (!m) throw new Error(`不是 ADR 文件名：${name}`);
  const { yaml, body } = splitFrontmatter(text);
  let meta = null;
  const errors = [];
  if (yaml === null) {
    errors.push("缺 frontmatter（ADR-0333 §2：每份 ADR 以 YAML frontmatter 起头）");
  } else {
    const parsed = parseFrontmatter(yaml);
    meta = parsed.meta;
    errors.push(...parsed.errors, ...validateMeta(meta));
  }
  const titleLine = body.split("\n").find((l) => l.startsWith("# "));
  return {
    name,
    stem: name.slice(0, -3),
    num: m[1],
    slug: m[2],
    title: titleLine ? titleLine.slice(2).trim() : "",
    meta,
    body,
    hasFrontmatter: yaml !== null,
    errors,
  };
}

/** 工作树里全部 ADR 文件名（排序）。 */
export function listAdrNames(dir = ADR_DIR) {
  return fs
    .readdirSync(dir)
    .filter((n) => ADR_FILE_RE.test(n))
    .sort();
}

/** 工作树里全部 ADR，Map<stem, adr>。 */
export function readAllAdrs(dir = ADR_DIR) {
  const map = new Map();
  for (const name of listAdrNames(dir)) {
    const adr = parseAdr(name, fs.readFileSync(path.join(dir, name), "utf8"));
    map.set(adr.stem, adr);
  }
  return map;
}

/** 已死（引用即红）：superseded / deprecated。 */
export function isDead(adr) {
  return adr.meta?.status === "superseded" || adr.meta?.status === "deprecated";
}

// ── 基准（不可改闸与引证闸的「改动行」共用）────────────────────────────────

export function git(args, opts = {}) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    ...opts,
  });
}

function tryGit(args) {
  try {
    return git(args, { stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/**
 * 解析两点比较的基准 → { sha, label }；不可用返回 null。
 *   --base <ref>      显式指定（lint-staged 传 HEAD）
 *   ADR_BASE 环境变量  CI 由 scripts/ci-gates.sh 设：PR = origin/develop，develop / main push = push 前的 SHA
 *   缺省              merge-base(origin/develop, HEAD)：本地只看本分支引入的改动，分支落后 develop 时
 *                     不会把 develop 上新增的 ADR 当成「被删」
 * 显式给了却解析不了 → 抛错（fail-closed，CI 里不许静默跳过）。
 */
export function resolveBase(argv = process.argv, env = process.env) {
  const i = argv.indexOf("--base");
  if (i !== -1 && (!argv[i + 1] || argv[i + 1].startsWith("--")))
    throw new Error("--base 后缺 ref");
  const explicit = i !== -1 ? argv[i + 1] : env.ADR_BASE || null;
  if (explicit) {
    const sha = tryGit(["rev-parse", "--verify", "--quiet", `${explicit}^{commit}`]);
    if (!sha) throw new Error(`基准 ${explicit} 解析不了（CI 里须先 fetch 该 SHA）`);
    return { sha, label: explicit };
  }
  const mb = tryGit(["merge-base", "origin/develop", "HEAD"]);
  if (mb) return { sha: mb, label: "merge-base(origin/develop, HEAD)" };
  const head = tryGit(["rev-parse", "--verify", "--quiet", "HEAD"]);
  return head ? { sha: head, label: "HEAD（无 origin/develop）" } : null;
}
