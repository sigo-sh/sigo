#!/usr/bin/env node
// hl-spot-display-name-drift.mjs
// Spot Token Display Name 映射表的对账脚本（SIGLA-1019，ADR-0167）。
//
// HL 官方没有「L1 名 → 显示名」的 API：映射表硬编码在官方前端 bundle 里，形如
//   function Ph(e,t,n){return{index:On(e),l1Name:t,displayName:n}}
//   var Fh={Testnet:[Ph(1204,`TZERO`,`USDT`),…],Mainnet:[Ph(268,`USDT0`,`USDT`),…],Local:[],Sandbox:[]}
// 仓库表 `packages/shared-kernel/src/network/spotTokenDisplayName.ts` 是它的手抄件，会随官方发版漂移。
//
// 本脚本：拉两网官方前端入口 HTML → 在其引用的 JS chunk 里按内容签名定位映射表 →
// 取**本网 bundle 的本网分支**（每份 bundle 都编进了两网表，但只有本网分支在该站点生效）→
// 与仓库表输出增删 diff。**只报告，不改文件**；按输出手改仓库表并更新文件头的 bundle 名与日期。
//
// 定位按内容签名（`{index,l1Name,displayName}` 构造函数 + 以它填充的 `{Testnet:[…],Mainnet:[…]}` 字面量）
// 而非文件名 / 混淆变量名；签名缺失 / 多处命中 / 表形状不对时一律报错退出，绝不输出空 diff 冒充「无漂移」。
// 不进 CI：依赖官方站点可达，漂移也不是任何 PR 引入的。形态对齐 `hl-strict-spot-drift.mjs`。
//
// 用法：
//   node scripts/hl-spot-display-name-drift.mjs                    # 联网对账
//   node scripts/hl-spot-display-name-drift.mjs --repo <file.ts>   # 拿指定文件当仓库表对账（验证脚本能报出增删）
//   node scripts/hl-spot-display-name-drift.mjs --self-test        # 离线自测解析器
// 退出码：0 = 两网均无漂移；1 = 有漂移（已打印增删）；2 = 拉取 / 定位 / 解析失败。
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REPO_TABLE_SRC = join(
  repoRoot,
  "packages/shared-kernel/src/network/spotTokenDisplayName.ts",
);

const NETWORKS = [
  {
    network: "mainnet",
    origin: "https://app.hyperliquid.xyz",
    bundleKey: "Mainnet",
    repoConst: "MAINNET_SPOT_TOKEN_DISPLAY_NAMES",
  },
  {
    network: "testnet",
    origin: "https://app.hyperliquid-testnet.xyz",
    bundleKey: "Testnet",
    repoConst: "TESTNET_SPOT_TOKEN_DISPLAY_NAMES",
  },
];

const TIMEOUT_MS = 20_000;

class ExtractError extends Error {}

// ── 纯解析（self-test 覆盖）────────────────────────────────────────────────────

/** HTML 里引用的同源 JS chunk（入口 script + modulepreload），去重保序。 */
export function referencedChunks(html) {
  const seen = new Set();
  for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)) seen.add(m[1]);
  return [...seen];
}

/** chunk 源码里 `import(...)` / 静态 import 引用的 `./xxx.js` 兄弟 chunk（给懒加载兜底一层）。 */
export function siblingChunks(source) {
  const seen = new Set();
  for (const m of source.matchAll(/["'`]\.\/([A-Za-z0-9_.-]+\.js)["'`]/g))
    seen.add(`/assets/${m[1]}`);
  return [...seen];
}

const IDENT = String.raw`[A-Za-z_$][\w$]*`;
const STRING_LIT = String.raw`(?:\x60[^\x60$]*\x60|"[^"]*"|'[^']*')`;
const unquote = (lit) => lit.slice(1, -1);
const escapeIdent = (name) => name.replace(/\$/g, "\\$");

/** 一条表项的规范形（diff 与输出共用）。 */
export const formatEntry = (e) => `${e.index} ${e.l1Name} → ${e.displayName}`;

/**
 * 在 chunk 源码里找映射表。命中返回 { Testnet: Entry[], Mainnet: Entry[], … }，未命中返回 null；
 * 签名命中但形状不对 → 抛 ExtractError。
 * 签名 = 构造函数 `function F(a,b,c){return{index:…,l1Name:b,displayName:c}}`
 *       + 同一 chunk 内一个只由 `F(数字,串,串)` 填充的 `{Key:[…],…}` 对象字面量。
 */
export function extractDisplayNameTables(source) {
  if (!source.includes("displayName")) return null;
  const ctorRe = new RegExp(
    String.raw`function (${IDENT})\((${IDENT}),(${IDENT}),(${IDENT})\)\{return\{index:[^{}]*?,l1Name:\3,displayName:\4\}\}`,
    "g",
  );
  const hits = [];
  for (const ctor of source.matchAll(ctorRe)) {
    const call = String.raw`${escapeIdent(ctor[1])}\(\d+,${STRING_LIT},${STRING_LIT}\)`;
    const branch = String.raw`${IDENT}:\[(?:${call},?)*\]`;
    const tableRe = new RegExp(String.raw`=\{((?:${branch},?)+)\}`, "g");
    // `{k:[]}` 这类空数组对象字面量也满足形状——至少含一次 F(...) 调用才算以它填充
    const tables = [...source.matchAll(tableRe)].filter((t) => new RegExp(call).test(t[1]));
    if (tables.length === 0)
      throw new ExtractError(`命中构造函数 ${ctor[1]}，但找不到以它填充的网络表（结构已变）`);
    for (const table of tables) hits.push(parseBranches(table[1], ctor[1]));
  }
  if (hits.length === 0) return null;
  if (hits.length > 1)
    throw new ExtractError(`同一 chunk 命中 ${hits.length} 处映射表签名，结构已变，需人工确认`);
  const tables = hits[0];
  for (const key of ["Testnet", "Mainnet"]) {
    if (!tables[key]) throw new ExtractError(`映射表缺少 ${key} 分支`);
    if (tables[key].length === 0) throw new ExtractError(`映射表 ${key} 分支为空`);
  }
  return tables;
}

function parseBranches(body, ctorName) {
  const callRe = new RegExp(
    String.raw`${escapeIdent(ctorName)}\((\d+),(${STRING_LIT}),(${STRING_LIT})\)`,
    "g",
  );
  const tables = {};
  for (const branch of body.matchAll(new RegExp(String.raw`(${IDENT}):\[([^\]]*)\]`, "g"))) {
    tables[branch[1]] = [...branch[2].matchAll(callRe)].map((c) => ({
      index: Number(c[1]),
      l1Name: unquote(c[2]),
      displayName: unquote(c[3]),
    }));
  }
  return tables;
}

/** 解析仓库表文件里 `const NAME: … = [ { index: N, l1Name: "…", displayName: "…" }, … ];`。 */
export function parseRepoTable(tsSource, constName) {
  const m = new RegExp(String.raw`const ${constName}\b[^=]*=\s*\[([\s\S]*?)\];`).exec(tsSource);
  if (!m) throw new ExtractError(`仓库表文件里找不到 ${constName}`);
  const body = m[1];
  const entryRe = /\{\s*index:\s*(\d+),\s*l1Name:\s*"([^"]+)",\s*displayName:\s*"([^"]+)"\s*\}/g;
  const entries = [...body.matchAll(entryRe)].map((x) => ({
    index: Number(x[1]),
    l1Name: x[2],
    displayName: x[3],
  }));
  // 每个 `{` 都必须是一条能解析的表项——否则就是格式变了，静默漏条会冒充「官方新增」
  const braces = (body.match(/\{/g) ?? []).length;
  if (braces !== entries.length)
    throw new ExtractError(
      `仓库表 ${constName} 有 ${braces - entries.length} 条无法解析（格式须为 { index, l1Name: "…", displayName: "…" }）`,
    );
  if (entries.length === 0) throw new ExtractError(`仓库表 ${constName} 为空`);
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.index)) throw new ExtractError(`仓库表 ${constName} 有重复 index ${e.index}`);
    seen.add(e.index);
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

/** 按内容签名在站点引用的 chunk 里定位映射表；入口 HTML 引用的 chunk 找不到时再下探一层兄弟 chunk。 */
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
      const tables = extractDisplayNameTables(src);
      if (tables) found.push({ chunk: p, tables });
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
  const located = [];
  for (const net of NETWORKS) located.push({ ...net, ...(await locate(net.origin)) });
  let drifted = false;
  for (const { network, origin, bundleKey, repoConst, chunk, tables } of located) {
    const official = tables[bundleKey];
    const repo = parseRepoTable(repoSrc, repoConst);
    const { added, removed } = diffTables(official, repo);
    console.log(`\n[${network}] ${origin}${chunk}`);
    console.log(`  官方 ${official.length} 条 / 仓库 ${repo.length} 条`);
    if (added.length === 0 && removed.length === 0) {
      console.log("  无漂移");
    } else {
      drifted = true;
      for (const e of added) console.log(`  + ${e}`);
      for (const e of removed) console.log(`  - ${e}`);
    }
    // 另一网 bundle 编进的本网分支不在本站生效，只作提示（常是官方下一版表的预告），不计漂移
    for (const other of located.filter((o) => o.network !== network)) {
      const ahead = diffTables(other.tables[bundleKey], official);
      if (ahead.added.length === 0 && ahead.removed.length === 0) continue;
      console.log(`  提示：${other.network} bundle 里的 ${network} 分支与本站不同（不计漂移）`);
      for (const e of ahead.added) console.log(`    + ${e}`);
      for (const e of ahead.removed) console.log(`    - ${e}`);
    }
  }
  console.log(
    drifted ? "\n有漂移：按上面 +/- 手改映射表并更新文件头 bundle 名与日期" : "\n两网均无漂移",
  );
  // 用 exitCode 而非 process.exit：输出接管道时后者可能截断尚未刷出的 +/- 行
  process.exitCode = drifted ? 1 : 0;
}

// ── self-test ───────────────────────────────────────────────────────────────────

function selfTest() {
  const ctor = "function Ph(e,t,n){return{index:On(e),l1Name:t,displayName:n}}";
  const table =
    "var Fh={Testnet:[Ph(1204,`TZERO`,`USDT`),Ph(100,`PUMP`,`PUMP-26`)],Mainnet:[Ph(268,`USDT0`,`USDT`)],Local:[],Sandbox:[]};";
  const T = [
    { index: 1204, l1Name: "TZERO", displayName: "USDT" },
    { index: 100, l1Name: "PUMP", displayName: "PUMP-26" },
  ];
  const M = [{ index: 268, l1Name: "USDT0", displayName: "USDT" }];
  const repoSrc = (name, rows) =>
    `const ${name}: readonly SpotTokenDisplayNameEntry[] = [\n${rows}\n];`;
  const cases = [
    {
      name: "当前官方形状（构造函数 + 四分支对象）",
      run: () => extractDisplayNameTables(`x=1;${ctor}${table}function g(){}`),
      expect: { Testnet: T, Mainnet: M, Local: [], Sandbox: [] },
    },
    {
      name: "混淆名 / 引号换形 / 分支换序仍命中",
      run: () =>
        extractDisplayNameTables(
          `function $a(a,b,c){return{index:Number(a),l1Name:b,displayName:c}}var q={Mainnet:[$a(268,"USDT0","USDT")],Testnet:[$a(1204,'TZERO','USDT'),$a(100,"PUMP","PUMP-26")]};`,
        ),
      expect: { Mainnet: M, Testnet: T },
    },
    {
      name: "无签名 → null",
      run: () => extractDisplayNameTables("const a={displayName:1};"),
      expect: null,
    },
    {
      name: "构造函数在但表换形状 → 报错",
      run: () => extractDisplayNameTables(`${ctor}var Fh=load(Ph);`),
      throws: /找不到以它填充的网络表/,
    },
    {
      name: "缺 Mainnet 分支 → 报错",
      run: () => extractDisplayNameTables(`${ctor}var Fh={Testnet:[Ph(1,\`A\`,\`B\`)]};`),
      throws: /缺少 Mainnet/,
    },
    {
      name: "Testnet 分支为空 → 报错",
      run: () =>
        extractDisplayNameTables(`${ctor}var Fh={Testnet:[],Mainnet:[Ph(1,\`A\`,\`B\`)]};`),
      throws: /Testnet 分支为空/,
    },
    {
      name: "无关的空数组对象字面量不算命中",
      run: () => extractDisplayNameTables(`var a={x:[],y:[]};${ctor}${table}var b={z:[]};`),
      expect: { Testnet: T, Mainnet: M, Local: [], Sandbox: [] },
    },
    {
      name: "两处表 → 报错",
      run: () => extractDisplayNameTables(`${ctor}${table}${table}`),
      throws: /命中 2 处/,
    },
    {
      name: "HTML 引用 chunk 去重",
      run: () =>
        referencedChunks(
          `<script src="/assets/index-x.js"></script><link rel="modulepreload" href="/assets/config-y.js"><link href="/assets/config-y.js">`,
        ),
      expect: ["/assets/index-x.js", "/assets/config-y.js"],
    },
    {
      name: "仓库表解析 + diff（改名 / 删条都报出）",
      run: () => {
        const repo = parseRepoTable(
          repoSrc(
            "T",
            `  { index: 1204, l1Name: "TZERO", displayName: "USDTX" },\n  { index: 7, l1Name: "X", displayName: "Y" },`,
          ),
          "T",
        );
        return diffTables(T, repo);
      },
      expect: {
        added: ["1204 TZERO → USDT", "100 PUMP → PUMP-26"],
        removed: ["1204 TZERO → USDTX", "7 X → Y"],
      },
    },
    {
      name: "仓库表与官方一致 → 零 diff",
      run: () =>
        diffTables(
          T,
          parseRepoTable(
            repoSrc(
              "T",
              `  { index: 1204, l1Name: "TZERO", displayName: "USDT" },\n  { index: 100, l1Name: "PUMP", displayName: "PUMP-26" },`,
            ),
            "T",
          ),
        ),
      expect: { added: [], removed: [] },
    },
    {
      name: "仓库表有无法解析的条目 → 报错（不静默漏条）",
      run: () =>
        parseRepoTable(
          repoSrc(
            "T",
            `  { index: 1, l1Name: "A", displayName: "B" },\n  { index: 2, l1Name: A },`,
          ),
          "T",
        ),
      throws: /1 条无法解析/,
    },
    {
      name: "仓库表重复 index → 报错",
      run: () =>
        parseRepoTable(
          repoSrc(
            "T",
            `  { index: 1, l1Name: "A", displayName: "B" },\n  { index: 1, l1Name: "C", displayName: "D" },`,
          ),
          "T",
        ),
      throws: /重复 index 1/,
    },
    {
      name: "仓库表常量缺失 → 报错",
      run: () => parseRepoTable("const X = [];", "M"),
      throws: /找不到 M/,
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
