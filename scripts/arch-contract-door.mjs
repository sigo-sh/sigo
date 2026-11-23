#!/usr/bin/env node
// 契约门收口审计（ADR-0319 §1 / §2，SIG-77）。四项，全部「审计仓库现状」，无 baseline：
//
//   A. 有 `/server` 门且有路由的 context 必须开 `/contract` 门。「有路由」= Worker 壳（apps/server | bot | strategy）里
//      有生产文件同时 import 该 context 的 `/server` 与 hono / `@sigla/contract-kit/hono`（即用它的实现挂了路由）。
//   B. 线上形状只经 `/contract`（测试 / 摆设文件同样受限）：契约门导出的每个名字，context 之外（其它 context、三个 Worker 壳、两壳、desktop、packages）
//      一律不准经 `.` / `/server` / `/shell` 门导入——否则同一份线上形状有了第二条依赖路径，兼容测试（SIG-79）围不住。
//      context 自己 `src/` 内部不受限（实现方本来就在内部 import 自己的 contract）。
//   C. 手写端点：Worker 壳（apps/{server,bot,strategy}/src）不准新增 `X.all|get|post|put|patch|delete("/…")` 直挂；端点一律
//      `defineEndpoint` + `mountEndpoint`。不适用 mountEndpoint 的（非 JSON 体 / 二进制 / WS 升级 / 运营台内部 API）进 EXEMPTIONS，
//      逐条写理由，cap 见下。存量已全部迁完（SIG-228 清零了 SIG-77 的棘轮基线并删掉它），此后任何手写路由即红。
//   D. 凡要鉴权的端点，鉴权必须在挂载的 `before` 里（先验会话、再读体与解析入参）：`mountEndpoint(...)` 的 handler 体内
//      不准直接调 `userSession` / `userActor` / `verifySession` / `.authenticate(`（SIG-226 / SIG-77）。
//
// 用法：node scripts/arch-contract-door.mjs   审计仓库现状（arch-audit 清单内）
//       --self-test 红绿环（ci-fixtures 自动发现）
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const ADR = "docs/adr/0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version.md §1";

/** Worker 壳：承载 HTTP / WS 路由的 apps。 */
const WORKER_SHELLS = ["apps/server", "apps/bot", "apps/strategy"];

/**
 * 手写路由豁免（C 项）。`{ file: 前缀或全路径, reason }`，裁定过的长期例外，逐条写理由；条目不再命中即「过期」报红。
 */
export const EXEMPTION_CAP = 8;
export const EXEMPTIONS = [
  {
    file: "apps/server/src/routes/ops/",
    reason:
      "运营台内部 API（ADR-0283）：唯一调用方是 apps/ops 同仓同发布的 SPA，不对外部署的两壳 / 旧版本客户端，没有「线上旧版本」可兼容，" +
      "路由由 Cloudflare Access 鉴权而不是契约；Sentry 告警 webhook 的门是 Sentry 签名",
  },
  {
    file: "apps/server/src/routes/security/cspReport.ts",
    reason:
      "CSP 违规上报：浏览器上报体的 content-type 是 application/csp-report / application/reports+json，不适用 mountEndpoint 的 JSON 入参解析（SIG-75 裁定）",
  },
  {
    file: "apps/server/src/routes/social/dmRoutes.ts",
    reason:
      "私信图片上传（multipart / 二进制体）与两条 WS 升级（升级握手由 DO 接管，帧形状已由 social/contract 的 defineSocket 约束）；其余端点已是 mountEndpoint",
  },
  {
    file: "apps/server/src/routes/social/groupRoutes.ts",
    reason: "群头像上传：二进制体，不适用 JSON 入参解析",
  },
  {
    file: "apps/bot/src/routes/uncontracted/",
    reason:
      "bot 不走契约的入口（SIG-228 裁定，集中在这一目录）：第三方回调（OAuth 授权回调 / DCR client metadata / 完成页、Telegram webhook——" +
      "地址登记在对方那里、形状由对方定）；Drive Picker 页与它的脚本 / 票据交换（bot 自己托管的公开页，凭 fragment 票据，不对两壳）；" +
      "字节端点（云电脑产物下载、文件上传、Skill 导出 zip / SKILL.md：体不是 JSON）；WS 升级（101，帧形状已由 bot/contract 的 " +
      "defineSocket 约束）；内部运维入口（computer-admin 封禁 / archive-probe 实测，Worker secret 鉴权，不对客户端）",
  },
  {
    file: "apps/server/src/routes/users/userSockets.ts",
    reason:
      "users 的两条 WS 升级（配对状态 / 待签实时通道）：升级握手由 DO 接管、回 101，不是 JSON 端点（SIG-228 从配对与待签路由里拆出）",
  },
  {
    file: "apps/server/src/routes/users/userRoutes.ts",
    reason: "`/media/*`：头像等静态媒体的二进制读取，响应不是 JSON",
  },
];

// ── 读仓库 ────────────────────────────────────────────────────────────────────

const TS_FILE = /\.(ts|tsx|mts)$/;
const TEST_FILE = /(\.test\.|\.integration\.test\.|\.spec\.|\/testing\/|\/__fixtures__\/)/;

function listFiles(dir) {
  const out = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "--", dir], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return out
    .split("\n")
    .filter(
      (f) => f && TS_FILE.test(f) && !f.endsWith(".d.ts") && fs.existsSync(path.join(ROOT, f)),
    );
}

/** 逐文件抽取 import / re-export 说明符与具名导入；纯语法，不建类型程序。 */
export function parseModule(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imports = [];
  const mountCalls = [];
  const rawRoutes = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const names = [];
      const clause = node.importClause;
      if (clause?.name) names.push("default");
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings))
        for (const el of clause.namedBindings.elements)
          names.push((el.propertyName ?? el.name).text);
      imports.push({ source: node.moduleSpecifier.text, names, line: lineOf(sf, node) });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const names = [];
      if (node.exportClause && ts.isNamedExports(node.exportClause))
        for (const el of node.exportClause.elements) names.push((el.propertyName ?? el.name).text);
      imports.push({ source: node.moduleSpecifier.text, names, line: lineOf(sf, node) });
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && callee.text === "mountEndpoint")
        mountCalls.push({ node, line: lineOf(sf, node) });
      if (
        ts.isPropertyAccessExpression(callee) &&
        ["all", "get", "post", "put", "patch", "delete"].includes(callee.name.text) &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0]) &&
        node.arguments[0].text.startsWith("/")
      )
        rawRoutes.push({ path: node.arguments[0].text, line: lineOf(sf, node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  // D：mountEndpoint 的 handler 体内直接鉴权。
  const authInHandler = [];
  const AUTH_CALLS = new Set(["userSession", "userActor", "verifySession"]);
  for (const { node } of mountCalls) {
    const walk = (n) => {
      if (ts.isCallExpression(n)) {
        const c = n.expression;
        if (ts.isIdentifier(c) && AUTH_CALLS.has(c.text))
          authInHandler.push({ name: c.text, line: lineOf(sf, n) });
        if (ts.isPropertyAccessExpression(c) && c.name.text === "authenticate")
          authInHandler.push({ name: ".authenticate", line: lineOf(sf, n) });
      }
      ts.forEachChild(n, walk);
    };
    // 只看 handler（第 3 个实参），`before` 在 options 对象里不会被误伤。
    if (node.arguments[2]) walk(node.arguments[2]);
  }
  return { imports, rawRoutes, authInHandler, mountsEndpoint: mountCalls.length > 0 };
}

function lineOf(sf, node) {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

/** 契约门导出的名字（TS checker 追到再导出末端）。 */
function contractExportNames(contextDir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, contextDir, "package.json"), "utf8"));
  const entry = pkg.exports?.["./contract"];
  if (typeof entry !== "string") return null;
  const file = path.resolve(ROOT, contextDir, entry);
  const program = ts.createProgram([file], {
    noEmit: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
  });
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(file);
  const sym = sf && checker.getSymbolAtLocation(sf);
  return new Set(sym ? checker.getExportsOfModule(sym).map((s) => s.name) : []);
}

/** 汇总成可审计的模型（纯数据，self-test 直接造一份喂 `audit`）。 */
export function collectModel() {
  const contexts = {};
  for (const name of fs.readdirSync(path.join(ROOT, "contexts"))) {
    const dir = `contexts/${name}`;
    const pkgPath = path.join(ROOT, dir, "package.json");
    if (!fs.existsSync(pkgPath)) continue;
    const exportsMap = JSON.parse(fs.readFileSync(pkgPath, "utf8")).exports ?? {};
    contexts[name] = {
      hasServer: "./server" in exportsMap,
      hasContract: "./contract" in exportsMap,
      contractNames: [...(contractExportNames(dir) ?? [])],
    };
  }
  const files = [];
  for (const root of ["contexts", "apps", "packages"])
    for (const f of listFiles(root)) {
      const text = fs.readFileSync(path.join(ROOT, f), "utf8");
      // 快筛：不含 `@sigla/` / hono / mountEndpoint 的文件不用解析。
      if (!/@sigla\/|from "hono|mountEndpoint|\.(all|get|post|put|patch|delete)\(\s*"\//.test(text))
        continue;
      files.push({ file: f, test: TEST_FILE.test(f), ...parseModule(f, text) });
    }
  return { contexts, files };
}

// ── 审计 ──────────────────────────────────────────────────────────────────────

const DOOR = /^@sigla\/([a-z0-9-]+)(?:\/(server|shell|testing|contract))?$/;

/** 文件属于哪个 context（`contexts/<ctx>/…`），否则 null。 */
const ownerContext = (file) => /^contexts\/([^/]+)\//.exec(file)?.[1] ?? null;

/** C 项当前计数：`{ file, count }`（豁免命中的文件不计）。 */
export function rawRouteCounts(model, exemptions = EXEMPTIONS) {
  const counts = [];
  for (const f of model.files) {
    if (
      f.test ||
      !WORKER_SHELLS.some((s) => f.file.startsWith(`${s}/src/`)) ||
      f.rawRoutes.length === 0
    )
      continue;
    if (
      exemptions.some(
        (e) => f.file === e.file || (e.file.endsWith("/") && f.file.startsWith(e.file)),
      )
    )
      continue;
    counts.push({ file: f.file, count: f.rawRoutes.length });
  }
  return counts.sort((a, b) => a.file.localeCompare(b.file));
}

export function audit(model, exemptions = EXEMPTIONS) {
  const violations = [];

  // A：有 /server 门且有路由 → 必须有 /contract。
  const routed = new Map(); // ctx → 首个路由文件
  for (const f of model.files) {
    if (f.test || !WORKER_SHELLS.some((s) => f.file.startsWith(`${s}/`))) continue;
    const usesHono = f.imports.some(
      (i) => i.source === "hono" || i.source === "@sigla/contract-kit/hono",
    );
    if (!usesHono) continue;
    for (const i of f.imports) {
      const m = DOOR.exec(i.source);
      if (m && m[2] === "server" && !routed.has(m[1])) routed.set(m[1], f.file);
    }
  }
  for (const [ctx, file] of routed) {
    const info = model.contexts[ctx];
    if (info?.hasServer && !info.hasContract)
      violations.push({
        rule: "A",
        where: `contexts/${ctx}/package.json`,
        message:
          `有 \`/server\` 门且已被 ${file} 挂成路由，却没开 \`/contract\` 门。` +
          "修法：在 `exports` 开 `./contract`，源码放 `src/contract/`，端点用 `defineEndpoint` 描述、Worker 侧 `mountEndpoint` 挂载。",
      });
  }

  // B：线上形状只经 /contract。
  for (const f of model.files) {
    const owner = ownerContext(f.file);
    for (const i of f.imports) {
      const m = DOOR.exec(i.source);
      if (!m) continue;
      const [, ctx, door] = m;
      if (door === "contract" || door === "testing" || ctx === owner) continue;
      const names = new Set(model.contexts[ctx]?.contractNames ?? []);
      const shapes = i.names.filter((n) => names.has(n));
      if (shapes.length > 0)
        violations.push({
          rule: "B",
          where: `${f.file}:${i.line}`,
          message:
            `从 \`${i.source}\` 取线上形状 ${shapes.join(", ")}。修法：改 \`import … from "@sigla/${ctx}/contract"\`；` +
            "线上形状只有 `/contract` 一条依赖路径（兼容测试 SIG-79 围的就是这棵树）。",
        });
    }
  }

  // C：手写端点（豁免之外一条都不许）。
  const hit = new Set();
  for (const f of model.files) {
    if (
      f.test ||
      !WORKER_SHELLS.some((s) => f.file.startsWith(`${s}/src/`)) ||
      f.rawRoutes.length === 0
    )
      continue;
    const ex = exemptions.find(
      (e) => f.file === e.file || (e.file.endsWith("/") && f.file.startsWith(e.file)),
    );
    if (ex) hit.add(ex);
  }
  for (const { file, count } of rawRouteCounts(model, exemptions))
    violations.push({
      rule: "C",
      where: file,
      message:
        `手写路由 ${count} 条：端点要 \`defineEndpoint\` 描述 + \`mountEndpoint\` 挂载。` +
        "确属非 JSON 体 / 二进制 / WS 升级的，进本脚本 EXEMPTIONS 并写理由。",
    });
  for (const ex of exemptions)
    if (!hit.has(ex))
      violations.push({
        rule: "C",
        where: "scripts/arch-contract-door.mjs EXEMPTIONS",
        message: `豁免 ${ex.file} 已不再命中（过期）。修法：删掉这条。`,
      });
  if (exemptions.length > EXEMPTION_CAP)
    violations.push({
      rule: "C",
      where: "scripts/arch-contract-door.mjs EXEMPTIONS",
      message: `豁免条目 ${exemptions.length} 超过 cap ${EXEMPTION_CAP}。修法：把端点迁到 mountEndpoint，别加豁免。`,
    });

  // D：handler 内直接鉴权。
  for (const f of model.files.filter((x) => !x.test))
    for (const a of f.authInHandler)
      violations.push({
        rule: "D",
        where: `${f.file}:${a.line}`,
        message:
          `\`mountEndpoint\` 的 handler 里直接调 \`${a.name}\`：鉴权要挂在 \`before\`（先验会话、再读体与解析入参，` +
          "未认证的坏请求不该拿到 400 入参形状）。修法：参照 `routes/social/socialAuth.ts` 的 `requireActor`，验过的结果按请求缓存。",
      });

  return violations;
}

// ── 入口 ──────────────────────────────────────────────────────────────────────

function report(violations) {
  for (const v of violations) console.error(`✗ [${v.rule}] ${v.where}\n    ${v.message}`);
  console.error(`\n契约门收口审计红 ${violations.length} 处（${ADR}）`);
}

function selfTest() {
  const mk = (file, text) => ({ file, ...parseModule(file, text) });
  const ctx = (over = {}) => ({
    hasServer: true,
    hasContract: true,
    contractNames: ["FooEndpoint", "FOO_PATH"],
    ...over,
  });
  const checks = [];
  const expectRules = (label, model, rules, exemptions = []) => {
    const got = [...new Set(audit(model, exemptions).map((v) => v.rule))].sort().join("");
    checks.push({ label, ok: got === rules, detail: `期望 [${rules}]，实得 [${got}]` });
  };

  const routeFile = mk(
    "apps/server/src/routes/foo/fooRoutes.ts",
    'import { Hono } from "hono";\nimport { x } from "@sigla/foo/server";\nexport const r = new Hono(); r.all("/", () => x);\n',
  );
  expectRules(
    "基线：全合规 → 绿",
    {
      contexts: { foo: ctx() },
      files: [mk("apps/server/src/a.ts", 'import { FooEndpoint } from "@sigla/foo/contract";\n')],
    },
    "",
  );
  expectRules(
    "A：有 /server 且被挂路由、没有 /contract → 红",
    { contexts: { foo: ctx({ hasContract: false, contractNames: [] }) }, files: [routeFile] },
    "AC",
  );
  expectRules(
    "A 阴性：没有路由的 context 缺 /contract → 绿",
    {
      contexts: { foo: ctx({ hasContract: false, contractNames: [] }) },
      files: [mk("apps/server/src/a.ts", 'import { x } from "@sigla/foo/server";\n')],
    },
    "",
  );
  expectRules(
    "B：壳 / 别的 context 经 /server 或 `.` 取契约导出名 → 红",
    {
      contexts: { foo: ctx() },
      files: [
        mk("apps/server/src/a.ts", 'import { FooEndpoint } from "@sigla/foo/server";\n'),
        mk("contexts/bar/src/b.ts", 'import { FOO_PATH } from "@sigla/foo";\n'),
      ],
    },
    "B",
  );
  expectRules(
    "B 阴性：context 自己内部 / 经 /contract / 非契约名 → 绿",
    {
      contexts: { foo: ctx() },
      files: [
        mk("contexts/foo/src/server.ts", 'export { FooEndpoint } from "@sigla/foo/server";\n'),
        mk(
          "apps/server/src/a.ts",
          'import { FooEndpoint } from "@sigla/foo/contract";\nimport { other } from "@sigla/foo/server";\n',
        ),
      ],
    },
    "",
  );
  expectRules(
    'C：Worker 壳手写 `.all("/…")` 路由 → 红',
    { contexts: {}, files: [mk("apps/server/src/routes/x/xRoutes.ts", 'r.all("/x", () => 1);\n')] },
    "C",
  );
  expectRules(
    "C 阴性：命中豁免 → 绿",
    { contexts: {}, files: [mk("apps/server/src/routes/x/xRoutes.ts", 'r.all("/x", () => 1);\n')] },
    "",
    [{ file: "apps/server/src/routes/x/xRoutes.ts", reason: "测试" }],
  );
  expectRules("C：豁免过期（文件已无手写路由）→ 红", { contexts: {}, files: [] }, "C", [
    { file: "apps/server/src/routes/x/xRoutes.ts", reason: "测试" },
  ]);
  expectRules(
    "D：mountEndpoint handler 内调 userSession / .authenticate → 红",
    {
      contexts: {},
      files: [
        mk(
          "apps/server/src/routes/x/xRoutes.ts",
          "mountEndpoint(app, ep, async (input, c) => { const s = await userSession(c, d); await subs.authenticate(id, t); return s; }, mount);\n",
        ),
      ],
    },
    "D",
  );
  expectRules(
    "D 阴性：鉴权在 before（options 里）/ 普通函数里 → 绿",
    {
      contexts: {},
      files: [
        mk(
          "apps/server/src/routes/x/xRoutes.ts",
          "async function requireSession(c) { await userSession(c, d); }\nmountEndpoint(app, ep, (input, c) => sessionOf(c), { ...mount, before: requireSession });\n",
        ),
      ],
    },
    "",
  );

  for (const c of checks)
    console.log(`${c.ok ? "✓" : "✗"} ${c.label}${c.ok ? "" : `（${c.detail}）`}`);
  const bad = checks.filter((c) => !c.ok);
  if (bad.length > 0) {
    console.error(`\n✗ arch-contract-door 红绿环 ${bad.length}/${checks.length} 红`);
    process.exit(1);
  }
  console.log(`\n✓ arch-contract-door 红绿环 ${checks.length}/${checks.length} 绿`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) selfTest();
  else {
    const violations = audit(collectModel(), EXEMPTIONS);
    if (violations.length > 0) {
      report(violations);
      process.exit(1);
    }
    console.log(
      "✓ 契约门收口审计绿（A 门齐全 / B 形状只经 /contract / C 无手写路由 / D 鉴权在 before）",
    );
  }
}
