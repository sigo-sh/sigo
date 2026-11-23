#!/usr/bin/env node
// hl-spot-token-links-drift.mjs
// Spot Token Links 映射表的对账脚本（SIGLA-1268）。
//
// HL 官方没有「displayName → 项目方外链」的 API：映射表硬编码在官方前端 bundle 里，形如
//   function jd(e){if(!e||!e.x&&!e.telegram&&!e.website)return null; … }
//   var Md={PURR:{x:`https://x.com/Hypurr`},HFUN:{x:`…`,telegram:`…`,website:`…`},…}
// 仓库表 `packages/shared-kernel/src/network/spotTokenLinks.ts` 是它的手抄件，会随官方发版漂移。
//
// 两网 bundle 各编自己的 `Md`（不像 Testnet/Mainnet 双分支表那样同一 chunk 两份），2026-10-12
// 实测两网字面量逐字节相同——脚本两网都拉，既对账仓库表，也把「两网是否仍相同」顺带报出
// （不同不算仓库漂移，但值得人工看一眼：可能是官方正在分网推送新表）。
//
// 定位按内容签名（`jd` 的 `!e.x&&!e.telegram&&!e.website` 判空函数 + 紧随其后的 `var X={…}` 表）
// 而非文件名 / 混淆变量名；签名缺失 / 多处命中 / 表形状不对时一律报错退出，绝不输出空 diff 冒充
// 「无漂移」。不进 CI：依赖官方站点可达，漂移也不是任何 PR 引入的。形态对齐
// `hl-spot-display-name-drift.mjs` / `hl-strict-spot-drift.mjs`。
//
// 用法：
//   node scripts/hl-spot-token-links-drift.mjs                    # 联网对账
//   node scripts/hl-spot-token-links-drift.mjs --repo <file.ts>   # 拿指定文件当仓库表对账（验证脚本能报出增删）
//   node scripts/hl-spot-token-links-drift.mjs --self-test        # 离线自测解析器
// 退出码：0 = 无漂移；1 = 有漂移（已打印增删）；2 = 拉取 / 定位 / 解析失败。
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REPO_TABLE_SRC = join(
  repoRoot,
  "packages/shared-kernel/src/network/spotTokenLinks.ts",
);
const REPO_CONST = "SPOT_TOKEN_LINKS_ENTRIES";

const ORIGINS = [
  { network: "mainnet", origin: "https://app.hyperliquid.xyz" },
  { network: "testnet", origin: "https://app.hyperliquid-testnet.xyz" },
];

const TIMEOUT_MS = 20_000;
const LINK_KEYS = ["x", "telegram", "website"];

class ExtractError extends Error {}

// ── 纯解析（self-test 覆盖）────────────────────────────────────────────────────

export function referencedChunks(html) {
  const seen = new Set();
  for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)) seen.add(m[1]);
  return [...seen];
}

export function siblingChunks(source) {
  const seen = new Set();
  for (const m of source.matchAll(/["'`]\.\/([A-Za-z0-9_.-]+\.js)["'`]/g))
    seen.add(`/assets/${m[1]}`);
  return [...seen];
}

const IDENT = String.raw`[A-Za-z_$][\w$]*`;
const KEY = String.raw`(?:${IDENT}|"[^"]*"|'[^']*')`;
const unquoteKey = (key) =>
  (key.startsWith('"') || key.startsWith("'")) && key.length >= 2 ? key.slice(1, -1) : key;

/** 一条表项的规范形（diff 与输出共用）：字段按固定顺序拼，忽略源里的书写顺序。 */
export function formatEntry(entry) {
  const fields = LINK_KEYS.filter((k) => entry[k] !== undefined)
    .map((k) => `${k}=${entry[k]}`)
    .join(" ");
  return `${entry.displayName}: ${fields}`;
}

/**
 * 在 chunk 源码里找 Spot Token Links 表。命中返回 `{ varName, entries }`，未命中返回 `null`；
 * 签名命中但形状不对 → 抛 ExtractError。
 * 签名 = 判空函数 `function F(e){if(!e||!e.x&&!e.telegram&&!e.website)return null; … }`
 *       + 紧随其后的 `var TABLE={…}` 对象字面量（表项值只含 x/telegram/website 三个可选字符串键）。
 */
export function extractSpotTokenLinksTable(source) {
  const guardRe = new RegExp(
    String.raw`function (${IDENT})\((${IDENT})\)\{if\(!\2\|\|!\2\.x&&!\2\.telegram&&!\2\.website\)return null;`,
    "g",
  );
  const hits = [...source.matchAll(guardRe)];
  if (hits.length === 0) return null;
  if (hits.length > 1)
    throw new ExtractError(`同一 chunk 命中 ${hits.length} 处判空函数签名，结构已变，需人工确认`);
  const guard = hits[0];
  const bodyOpenIdx = guard.index + guard[0].indexOf("{");
  const funcEnd = findMatchingBrace(source, bodyOpenIdx);

  const tableRe = new RegExp(String.raw`^\s*var (${IDENT})=\{`);
  const tail = source.slice(funcEnd + 1, funcEnd + 200);
  const tableMatch = tableRe.exec(tail);
  if (!tableMatch)
    throw new ExtractError(`命中判空函数，但紧随其后找不到 \`var X={…}\` 映射表（结构已变）`);
  const varName = tableMatch[1];
  const tableOpenIdx = funcEnd + 1 + tableMatch[0].length - 1;
  const tableEnd = findMatchingBrace(source, tableOpenIdx);
  const body = source.slice(tableOpenIdx + 1, tableEnd);
  return { varName, entries: parseEntries(body) };
}

function findMatchingBrace(source, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new ExtractError("括号不匹配，解析到文件末尾仍未收口");
}

function parseEntries(body) {
  const entries = [];
  const entryHeadRe = new RegExp(String.raw`(${KEY}):\{`, "g");
  let match;
  while ((match = entryHeadRe.exec(body)) !== null) {
    const displayName = unquoteKey(match[1]);
    const valueOpenIdx = match.index + match[0].length - 1;
    const valueEnd = findMatchingBrace(body, valueOpenIdx);
    const valueBody = body.slice(valueOpenIdx + 1, valueEnd);
    const entry = { displayName };
    for (const key of LINK_KEYS) {
      const fieldRe = new RegExp(String.raw`${key}:\x60([^\x60]*)\x60`);
      const fieldMatch = fieldRe.exec(valueBody);
      if (fieldMatch) entry[key] = fieldMatch[1];
    }
    if (!LINK_KEYS.some((k) => entry[k] !== undefined))
      throw new ExtractError(`表项 ${displayName} 解不出任何 x/telegram/website（结构已变）`);
    entries.push(entry);
    entryHeadRe.lastIndex = valueEnd + 1;
  }
  if (entries.length === 0) throw new ExtractError("映射表为空");
  return entries;
}

/** 解析仓库表文件里 `const SPOT_TOKEN_LINKS_ENTRIES: … = [ { displayName: "…", x?: "…", … }, … ];`。 */
export function parseRepoTable(tsSource) {
  const m = new RegExp(String.raw`const ${REPO_CONST}\b[^=]*=\s*\[([\s\S]*?)\n\];`).exec(tsSource);
  if (!m) throw new ExtractError(`仓库表文件里找不到 ${REPO_CONST}`);
  const body = m[1];
  const entryRe =
    /\{\s*displayName:\s*"([^"]+)"((?:,\s*(?:x|telegram|website):\s*"(?:[^"\\]|\\.)*")*)\s*,?\s*\}/g;
  const entries = [];
  for (const entryMatch of body.matchAll(entryRe)) {
    const entry = { displayName: entryMatch[1] };
    const fieldRe = /(x|telegram|website):\s*"((?:[^"\\]|\\.)*)"/g;
    for (const fieldMatch of entryMatch[2].matchAll(fieldRe)) {
      entry[fieldMatch[1]] = fieldMatch[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    entries.push(entry);
  }
  const braces = (body.match(/\{/g) ?? []).length;
  if (braces !== entries.length)
    throw new ExtractError(
      `仓库表 ${REPO_CONST} 有 ${braces - entries.length} 条无法解析（格式须为 { displayName: "…", x?/telegram?/website?: "…" }）`,
    );
  if (entries.length === 0) throw new ExtractError(`仓库表 ${REPO_CONST} 为空`);
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.displayName))
      throw new ExtractError(`仓库表 ${REPO_CONST} 有重复 displayName ${e.displayName}`);
    seen.add(e.displayName);
  }
  return entries;
}

export function diffTables(official, repo) {
  const officialSet = new Set(official.map(formatEntry));
  const repoSet = new Set(repo.map(formatEntry));
  return {
    added: [...officialSet].filter((x) => !repoSet.has(x)),
    removed: [...repoSet].filter((x) => !officialSet.has(x)),
  };
}

// ── 联网 ────────────────────────────────────────────────────────────────────────

async function fetchText(url) {
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new ExtractError(`拉取失败 ${url}：${err.message}`);
  }
  if (!res.ok) throw new ExtractError(`拉取失败 ${url}：HTTP ${res.status}`);
  return res.text();
}

async function locate(origin) {
  const html = await fetchText(`${origin}/`);
  const entryChunks = referencedChunks(html);
  if (entryChunks.length === 0)
    throw new ExtractError(`${origin} 入口 HTML 未引用任何 /assets/*.js`);
  const scanned = new Map();
  const scan = async (paths) => {
    const found = [];
    for (const p of paths) {
      if (scanned.has(p)) continue;
      const src = await fetchText(`${origin}${p}`);
      scanned.set(p, src);
      const table = extractSpotTokenLinksTable(src);
      if (table) found.push({ chunk: p, ...table });
    }
    return found;
  };
  let found = await scan(entryChunks);
  if (found.length === 0) {
    const siblings = [...new Set([...scanned.values()].flatMap(siblingChunks))];
    found = await scan(siblings);
  }
  if (found.length === 0) {
    throw new ExtractError(
      `${origin} 已扫 ${scanned.size} 个 chunk，均未命中映射表签名（bundle 结构可能已变）`,
    );
  }
  if (found.length > 1) {
    throw new ExtractError(
      `${origin} 有 ${found.length} 个 chunk 命中映射表签名：${found.map((f) => f.chunk).join(", ")}`,
    );
  }
  return found[0];
}

function repoTablePath() {
  const i = process.argv.indexOf("--repo");
  if (i === -1) return DEFAULT_REPO_TABLE_SRC;
  const p = process.argv[i + 1];
  if (!p) throw new ExtractError("--repo 需要一个文件路径");
  return resolve(p);
}

async function check() {
  const repoPath = repoTablePath();
  const repoSrc = readFileSync(repoPath, "utf8");
  const repo = parseRepoTable(repoSrc);

  const located = [];
  for (const { network, origin } of ORIGINS)
    located.push({ network, origin, ...(await locate(origin)) });

  const [first, ...rest] = located;
  for (const other of rest) {
    const cross = diffTables(first.entries, other.entries);
    if (cross.added.length > 0 || cross.removed.length > 0) {
      console.log(
        `提示：${first.network} 与 ${other.network} 的官方表不同（不计漂移，供人工复核）`,
      );
      for (const e of cross.added) console.log(`  ${first.network} 有/${other.network} 无：${e}`);
      for (const e of cross.removed) console.log(`  ${other.network} 有/${first.network} 无：${e}`);
    }
  }

  // 两网表不同时各自对账仓库表；相同时报一次即可
  const toCheck = located.filter(
    (loc, i) =>
      i === 0 ||
      diffTables(located[0].entries, loc.entries).added.length > 0 ||
      diffTables(located[0].entries, loc.entries).removed.length > 0,
  );
  let drifted = false;
  for (const { network, origin, chunk, entries } of toCheck) {
    const { added, removed } = diffTables(entries, repo);
    console.log(`\n[${network}] ${origin}${chunk}`);
    console.log(`  官方 ${entries.length} 条 / 仓库 ${repo.length} 条`);
    if (added.length === 0 && removed.length === 0) {
      console.log("  无漂移");
    } else {
      drifted = true;
      for (const e of added) console.log(`  + ${e}`);
      for (const e of removed) console.log(`  - ${e}`);
    }
  }
  console.log(drifted ? "\n有漂移：按上面 +/- 手改映射表并更新文件头 chunk 名与日期" : "\n无漂移");
  process.exitCode = drifted ? 1 : 0;
}

// ── self-test ───────────────────────────────────────────────────────────────────

function selfTest() {
  const guard = "function jd(e){if(!e||!e.x&&!e.telegram&&!e.website)return null;return x(e)}";
  const table =
    "var Md={PURR:{x:`https://x.com/Hypurr`},HFUN:{x:`https://x.com/h`,telegram:`https://t.me/h`,website:`https://h.fun/`}};";
  const T = [
    { displayName: "PURR", x: "https://x.com/Hypurr" },
    {
      displayName: "HFUN",
      x: "https://x.com/h",
      telegram: "https://t.me/h",
      website: "https://h.fun/",
    },
  ];
  const repoSrc = (rows) => `const ${REPO_CONST}: readonly SpotTokenLinksEntry[] = [\n${rows}\n];`;

  const cases = [
    {
      name: "当前官方形状（判空函数 + 紧随 var 表）",
      run: () => extractSpotTokenLinksTable(`${guard}${table}function g(){}`),
      expect: { varName: "Md", entries: T },
    },
    {
      name: "混淆名换形仍命中（参数名/函数名/变量名都可不同）",
      run: () =>
        extractSpotTokenLinksTable(
          `function $a(b){if(!b||!b.x&&!b.telegram&&!b.website)return null;return 1}var q={PURR:{x:\`https://x.com/Hypurr\`},HFUN:{x:\`https://x.com/h\`,telegram:\`https://t.me/h\`,website:\`https://h.fun/\`}};`,
        ),
      expect: { varName: "q", entries: T },
    },
    {
      name: "字段书写顺序不同仍命中（diff 按规范形比较，顺序不敏感）",
      run: () =>
        extractSpotTokenLinksTable(
          `${guard}var Md={ADHD:{website:\`https://a.com\`,x:\`https://x.com/a\`,telegram:\`https://t.me/a\`}};`,
        ),
      expect: {
        varName: "Md",
        entries: [
          {
            displayName: "ADHD",
            x: "https://x.com/a",
            telegram: "https://t.me/a",
            website: "https://a.com",
          },
        ],
      },
    },
    {
      name: "无签名 → null",
      run: () => extractSpotTokenLinksTable("const a={x:1};"),
      expect: null,
    },
    {
      name: "判空函数在但紧随其后不是 var 表 → 报错",
      run: () => extractSpotTokenLinksTable(`${guard}var other=load();`),
      throws: /找不到.*映射表/,
    },
    {
      name: "两处判空函数 → 报错",
      run: () => extractSpotTokenLinksTable(`${guard}${table}${guard}${table}`),
      throws: /命中 2 处/,
    },
    {
      name: "表项解不出任何外链键 → 报错（不静默漏条）",
      run: () => extractSpotTokenLinksTable(`${guard}var Md={EMPTY:{other:1}};`),
      throws: /EMPTY 解不出/,
    },
    {
      name: "带数字开头/带引号的键（如 2Z）可解析",
      run: () =>
        extractSpotTokenLinksTable(
          `${guard}var Md={"2Z":{x:\`https://x.com/u\`,website:\`https://u.xyz/\`}};`,
        ),
      expect: {
        varName: "Md",
        entries: [{ displayName: "2Z", x: "https://x.com/u", website: "https://u.xyz/" }],
      },
    },
    {
      name: "仓库表解析 + diff（改值 / 删条都报出）",
      run: () => {
        const repo = parseRepoTable(
          repoSrc(
            '  { displayName: "PURR", x: "https://x.com/Hypurr-wrong" },\n  { displayName: "GONE", x: "https://x.com/gone" },',
          ),
        );
        return diffTables(T, repo);
      },
      expect: {
        added: [
          "PURR: x=https://x.com/Hypurr",
          "HFUN: x=https://x.com/h telegram=https://t.me/h website=https://h.fun/",
        ],
        removed: ["PURR: x=https://x.com/Hypurr-wrong", "GONE: x=https://x.com/gone"],
      },
    },
    {
      name: "仓库表与官方一致 → 零 diff",
      run: () =>
        diffTables(
          T,
          parseRepoTable(
            repoSrc(
              '  { displayName: "PURR", x: "https://x.com/Hypurr" },\n  { displayName: "HFUN", x: "https://x.com/h", telegram: "https://t.me/h", website: "https://h.fun/" },',
            ),
          ),
        ),
      expect: { added: [], removed: [] },
    },
    {
      name: "仓库表有无法解析的条目 → 报错",
      run: () =>
        parseRepoTable(
          repoSrc('  { displayName: "A", x: "https://x.com/a" },\n  { displayName: B },'),
        ),
      throws: /1 条无法解析/,
    },
    {
      name: "仓库表重复 displayName → 报错",
      run: () =>
        parseRepoTable(
          repoSrc(
            '  { displayName: "A", x: "https://x.com/a" },\n  { displayName: "A", x: "https://x.com/b" },',
          ),
        ),
      throws: /重复 displayName A/,
    },
    {
      name: "仓库表常量缺失 → 报错",
      run: () => parseRepoTable("const OTHER = [];"),
      throws: /找不到/,
    },
  ];

  let failed = 0;
  for (const c of cases) {
    let ok;
    let detail = "";
    try {
      const got = c.run();
      ok = !c.throws && JSON.stringify(got) === JSON.stringify(c.expect);
      if (!ok) detail = ` 得到 ${JSON.stringify(got)}`;
    } catch (err) {
      ok = Boolean(c.throws) && err instanceof ExtractError && c.throws.test(err.message);
      if (!ok) detail = ` 抛出 ${err.message}`;
    }
    console.log(`${ok ? "✓" : "✗"} ${c.name}${detail}`);
    if (!ok) failed++;
  }
  if (failed > 0) {
    console.error(`\n${failed} 条 self-test 失败`);
    process.exit(1);
  }
  console.log("\nself-test 全通过");
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  check().catch((err) => {
    console.error(`\n✗ ${err instanceof ExtractError ? err.message : err.stack}`);
    process.exitCode = 2;
  });
}
