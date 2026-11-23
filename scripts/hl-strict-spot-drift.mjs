#!/usr/bin/env node
// hl-strict-spot-drift.mjs
// spot Strict Market 白名单的对账脚本（SIGLA-859）。
//
// HL 官方没有 Strict Market 的 API：名单硬编码在官方前端 bundle 里，形如
//   pt=o.chain===`Mainnet`?`0x….0x…`.split(`.`):[`0x…`,…]
// 且在 market selector 里以 `pt.includes(e.spotId??``)` 过滤 spot 行。仓库名单
// `contexts/spot/src/infrastructure/strictSpotTokenIds.ts` 是它的手抄件，会随官方发版漂移。
//
// 本脚本：拉两网官方前端入口 HTML → 在其引用的 JS chunk 里按内容签名定位白名单 →
// 取**本网 bundle 的本网分支**（mainnet bundle 的 Mainnet 分支 / testnet bundle 的非 Mainnet 分支；
// 每份 bundle 都编进了两网名单，但只有本网分支会在该站点生效）→ 与仓库名单输出增删 diff。
// **只报告，不改文件**；按输出手改名单并更新文件头的 bundle 名与日期。
//
// 定位按内容签名而非文件名（chunk 名 `series-*` 只是当前拆包结果）；签名缺失 / 多处命中 /
// 解析出非 tokenId 值时一律报错退出，绝不输出空 diff 冒充「无漂移」。
// 不进 CI：依赖官方站点可达，漂移也不是任何 PR 引入的。
//
// 用法：
//   node scripts/hl-strict-spot-drift.mjs              # 联网对账
//   node scripts/hl-strict-spot-drift.mjs --self-test  # 离线自测解析器
// 退出码：0 = 两网均无漂移；1 = 有漂移（已打印增删）；2 = 拉取 / 定位 / 解析失败。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_LIST_SRC = join(repoRoot, "contexts/spot/src/infrastructure/strictSpotTokenIds.ts");

const NETWORKS = [
  {
    network: "mainnet",
    origin: "https://app.hyperliquid.xyz",
    repoConst: "MAINNET_STRICT_SPOT_TOKEN_IDS",
  },
  {
    network: "testnet",
    origin: "https://app.hyperliquid-testnet.xyz",
    repoConst: "TESTNET_STRICT_SPOT_TOKEN_IDS",
  },
];

const TOKEN_ID = /^0x[0-9a-f]{32}$/;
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

const STRING_LIT = String.raw`(?:\x60[^\x60$]*\x60|"[^"]*"|'[^']*')`;
const unquote = (lit) => lit.slice(1, -1);

/** 从 `pos` 起解析一个名单表达式：`"a.b".split(".")` 或 `["a","b"]`。返回 { ids, end }。 */
function parseListExpr(src, pos) {
  const split = new RegExp(String.raw`^(${STRING_LIT})\.split\((${STRING_LIT})\)`).exec(
    src.slice(pos),
  );
  if (split) {
    const ids = unquote(split[1]).split(unquote(split[2]));
    return { ids, end: pos + split[0].length };
  }
  const arr = new RegExp(String.raw`^\[((?:${STRING_LIT},?)*)\]`).exec(src.slice(pos));
  if (arr) {
    const ids = [...arr[1].matchAll(new RegExp(STRING_LIT, "g"))].map((m) => unquote(m[0]));
    return { ids, end: pos + arr[0].length };
  }
  throw new ExtractError(`无法解析名单表达式：${src.slice(pos, pos + 80)}…`);
}

/**
 * 在 chunk 源码里找 Strict 白名单三元式。命中返回 { mainnet, testnet }，未命中返回 null；
 * 签名命中但形状不对 → 抛 ExtractError。
 * 签名 = `V=X.chain===\`Mainnet\`?LIST:LIST` 且同一 chunk 内存在 `V.includes(….spotId`。
 */
export function extractStrictLists(source) {
  const head = /([A-Za-z_$][\w$]*)=[A-Za-z_$][\w$.]*\.chain===(?:`Mainnet`|"Mainnet"|'Mainnet')\?/g;
  const hits = [];
  for (const m of source.matchAll(head)) {
    const name = m[1];
    const usedAsSpotFilter = new RegExp(
      String.raw`(?<![\w$.])${name.replace(/\$/g, "\\$")}\.includes\([\w$.]+\.spotId\b`,
    );
    if (!usedAsSpotFilter.test(source)) continue;
    const main = parseListExpr(source, m.index + m[0].length);
    if (source[main.end] !== ":") throw new ExtractError(`三元式 ${name} 缺少 testnet 分支`);
    const test = parseListExpr(source, main.end + 1);
    hits.push({ mainnet: main.ids, testnet: test.ids });
  }
  if (hits.length === 0) return null;
  if (hits.length > 1)
    throw new ExtractError(`同一 chunk 命中 ${hits.length} 处白名单签名，结构已变，需人工确认`);
  const lists = hits[0];
  for (const [net, ids] of Object.entries(lists)) {
    if (ids.length === 0) throw new ExtractError(`${net} 分支名单为空`);
    const bad = ids.find((id) => !TOKEN_ID.test(id));
    if (bad !== undefined)
      throw new ExtractError(`${net} 分支含非 tokenId 值：${JSON.stringify(bad)}`);
  }
  return lists;
}

/** 解析仓库名单文件里 `const NAME = new Set([...])` 的 tokenId。 */
export function parseRepoList(tsSource, constName) {
  const m = new RegExp(String.raw`const ${constName} = new Set\(\[([\s\S]*?)\]\)`).exec(tsSource);
  if (!m) throw new ExtractError(`仓库名单文件里找不到 ${constName}`);
  const ids = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  if (ids.length === 0) throw new ExtractError(`仓库名单 ${constName} 为空`);
  // 小写校验同样必要：isStrictSpotToken 把入参转小写后查 Set，大写条目永远命中不了
  const bad = ids.find((id) => !TOKEN_ID.test(id));
  if (bad !== undefined)
    throw new ExtractError(`仓库名单 ${constName} 含非 tokenId 值：${JSON.stringify(bad)}`);
  return ids;
}

export function diffLists(official, repo) {
  const officialSet = new Set(official);
  const repoSet = new Set(repo);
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

/** 按内容签名在站点引用的 chunk 里定位白名单；入口 HTML 引用的 chunk 找不到时再下探一层兄弟 chunk。 */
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
      const lists = extractStrictLists(src);
      if (lists) found.push({ chunk: p, lists });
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
      `${origin} 已扫 ${scanned.size} 个 chunk，均未命中白名单签名（bundle 结构可能已变）`,
    );
  }
  if (found.length > 1) {
    throw new ExtractError(
      `${origin} 有 ${found.length} 个 chunk 命中白名单签名：${found.map((f) => f.chunk).join(", ")}`,
    );
  }
  return found[0];
}

async function check() {
  const repoSrc = readFileSync(REPO_LIST_SRC, "utf8");
  const located = [];
  for (const net of NETWORKS) located.push({ ...net, ...(await locate(net.origin)) });
  let drifted = false;
  for (const { network, origin, repoConst, chunk, lists } of located) {
    const official = lists[network];
    const repo = parseRepoList(repoSrc, repoConst);
    const { added, removed } = diffLists(official, repo);
    console.log(`\n[${network}] ${origin}${chunk}`);
    console.log(`  官方 ${new Set(official).size} 个 / 仓库 ${new Set(repo).size} 个`);
    if (added.length === 0 && removed.length === 0) {
      console.log("  无漂移");
    } else {
      drifted = true;
      for (const id of added) console.log(`  + ${id}`);
      for (const id of removed) console.log(`  - ${id}`);
    }
    // 另一网 bundle 编进的本网分支不在本站生效，只作提示（常是官方下一版名单的预告），不计漂移
    for (const other of located.filter((o) => o.network !== network)) {
      const ahead = diffLists(other.lists[network], official);
      if (ahead.added.length === 0 && ahead.removed.length === 0) continue;
      console.log(`  提示：${other.network} bundle 里的 ${network} 分支与本站不同（不计漂移）`);
      for (const id of ahead.added) console.log(`    + ${id}`);
      for (const id of ahead.removed) console.log(`    - ${id}`);
    }
  }
  console.log(
    drifted ? "\n有漂移：按上面 +/- 手改名单并更新文件头 bundle 名与日期" : "\n两网均无漂移",
  );
  // 用 exitCode 而非 process.exit：输出接管道时后者可能截断尚未刷出的 +/- 行
  process.exitCode = drifted ? 1 : 0;
}

// ── self-test ───────────────────────────────────────────────────────────────────

function selfTest() {
  const A = `0x${"a".repeat(32)}`;
  const B = `0x${"b".repeat(32)}`;
  const C = `0x${"c".repeat(32)}`;
  const tail = "function f(e){return a&&!pt.includes(e.spotId??``)}";
  const cases = [
    {
      name: "split 形 + 数组形（当前官方形状）",
      run: () =>
        extractStrictLists(
          `x=1,pt=o.chain===\`Mainnet\`?\`${A}.${B}\`.split(\`.\`):[\`${C}\`];${tail}`,
        ),
      expect: { mainnet: [A, B], testnet: [C] },
    },
    {
      name: "双引号 + 两边都是数组",
      run: () =>
        extractStrictLists(`pt=cfg.net.chain==="Mainnet"?["${A}","${B}"]:["${C}"];${tail}`),
      expect: { mainnet: [A, B], testnet: [C] },
    },
    {
      name: "有三元式但没当 spotId 过滤用 → 不算命中",
      run: () =>
        extractStrictLists(`pt=o.chain===\`Mainnet\`?[\`${A}\`]:[\`${C}\`];qt.includes(e.spotId)`),
      expect: null,
    },
    {
      name: "无签名 → null",
      run: () => extractStrictLists("const a=1;"),
      expect: null,
    },
    {
      name: "名单含非 tokenId → 报错",
      run: () => extractStrictLists(`pt=o.chain===\`Mainnet\`?[\`BTC\`]:[\`${C}\`];${tail}`),
      throws: /非 tokenId/,
    },
    {
      name: "名单为空 → 报错",
      run: () => extractStrictLists(`pt=o.chain===\`Mainnet\`?[\`${A}\`]:[];${tail}`),
      throws: /为空/,
    },
    {
      name: "名单表达式换形状 → 报错",
      run: () => extractStrictLists(`pt=o.chain===\`Mainnet\`?load():[\`${C}\`];${tail}`),
      throws: /无法解析/,
    },
    {
      name: "HTML 引用 chunk 去重",
      run: () =>
        referencedChunks(
          `<script src="/assets/index-x.js"></script><link rel="modulepreload" href="/assets/series-y.js"><link href="/assets/series-y.js">`,
        ),
      expect: ["/assets/index-x.js", "/assets/series-y.js"],
    },
    {
      name: "兄弟 chunk 引用",
      run: () => siblingChunks(`import("./series-Z.js");import{a}from"./b-1.js"`),
      expect: ["/assets/series-Z.js", "/assets/b-1.js"],
    },
    {
      name: "仓库名单解析 + diff（官方重复项去重）",
      run: () => {
        const repo = parseRepoList(`const M = new Set([\n  "${A}",\n  "${B}",\n]);`, "M");
        return diffLists([A, C, C], repo);
      },
      expect: { added: [C], removed: [B] },
    },
    {
      name: "仓库名单含大写 tokenId → 报错（运行时永远命中不了）",
      run: () =>
        parseRepoList(`const M = new Set([\n  "${A.toUpperCase().replace("0X", "0x")}",\n]);`, "M"),
      throws: /非 tokenId/,
    },
    {
      name: "仓库名单常量缺失 → 报错",
      run: () => parseRepoList("const X = new Set([]);", "M"),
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
