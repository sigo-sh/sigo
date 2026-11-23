#!/usr/bin/env node
// arch-headless-purity.mjs
// 「headless 默认门纯净度」传递闭包探针（ADR-0049）。
//
// 根因背景：ADR-0049 把 feature context 收敛为**纯 headless 单 `.` 门**——`.` = 平台中立 headless
// Published Language（apps/web + apps/mobile 共同消费，RN/Hermes 可直接消费），web JSX 全回壳 apps/*。
// 横向包（如 `@sigla/trade-settings`）不受此收敛约束、可合法保留 `.`+`/web` 双门（ADR-0049 carve-out），
// 但其 `.` 门同样须 mobile-safe。这条不变量靠「`.` 门的传递闭包零 web UI 栈依赖」成立。
//
// ESLint 是 per-file、不做传递图分析 → 抓不到「某 headless hook 间接 import 了 uikit」这类污染。
// 一旦 `.` 门被 web 栈污染，apps/mobile 只会在 **Metro 打包时** 才崩（晚、且现象隐晦）。
// 本探针把该失败模式从「RN 打包炸」前移成「CI 红」：
//   对每个 contexts/* context 包，walk 其 `.` 门入口的传递闭包
//   （相对 import + @sigla/* 工作区包跟到各自 `.` 门），命中任一 web 栈依赖即响亮报错。
//   无条件覆盖所有 context——不以「是否声明 `./web`」为门槛（详见下方 targets 选取注）。
//
// web 栈 = @sigla/uikit / @sigla/widgets / lucide-react / react-dom / 任意 @sigla/*/web 子路径。
// （react 本身不算——RN 自带 React；@tanstack / zustand / @nktkas / bignumber 等三方均 RN 安全。）
//
// 自动发现：新增 contexts/* context 自动纳入，无需改脚本（单一事实源 = contexts/* 各包 package.json 的 `.` 出口）。
//
// 用法：node scripts/arch-headless-purity.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 容器/worktree 友好：脚本相对锚定仓库根，禁用 git rev-parse（见 memory harness-scope-registry）。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// web 栈污染源：裸包前缀 + @sigla/*/web 子路径门。各门在此基础上叠加自己的规格（见 GATES）。
const TAINT = [
  /^@sigla\/uikit(\/|$)/,
  /^@sigla\/widgets(\/|$)/,
  /^lucide-react(\/|$)/,
  /^react-dom(\/|$)/,
  /^@sigla\/[a-z-]+\/web$/,
];
const isTaint = (spec, taint) => taint.some((re) => re.test(spec));

// 扫 contexts/*、packages/* 与 tooling/* 的 package.json，建工作区映射（@sigla 单一事实源）。
function loadWorkspace() {
  const map = new Map();
  for (const bucket of ["contexts", "packages", "tooling"]) {
    const base = path.join(ROOT, bucket);
    if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base)) {
      const pj = path.join(base, name, "package.json");
      if (!fs.existsSync(pj)) continue;
      const json = JSON.parse(fs.readFileSync(pj, "utf8"));
      if (json.name)
        map.set(json.name, { dir: path.join(base, name), exports: json.exports ?? {} });
    }
  }
  return map;
}

const WS = loadWorkspace();

// 把 import specifier 解析到磁盘文件：相对路径 or @sigla 工作区包（跟到其 exports 目标）。
// 三方包（node_modules）→ 返回 null（叶子，RN 安全，不深入）。
function resolveSpec(spec, fromFile) {
  if (spec.startsWith(".")) {
    const base = path.resolve(path.dirname(fromFile), spec);
    for (const e of [".ts", ".tsx", ".d.ts", "/index.ts", "/index.tsx"]) {
      if (fs.existsSync(base + e)) return base + e;
    }
    if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;
    return null;
  }
  // @sigla 工作区包：解析 exports 子路径（默认 "."）。例 "@sigla/spot" → spot 的 ".門"。
  for (const [name, info] of WS) {
    if (spec === name || spec.startsWith(name + "/")) {
      const sub = spec === name ? "." : "." + spec.slice(name.length);
      const target = info.exports[sub];
      if (typeof target === "string") return path.join(info.dir, target);
      return null; // 未声明的子路径（理应被 lint 拦的深 import）→ 不深入
    }
  }
  return null; // 三方包
}

// 注意：用 matchAll + 每次新建 regex（非共享 /g const）。共享 /g regex 的 lastIndex 会被
// 递归 walk 互相污染 → 静默漏 import。先把本文件全部 specifier 收成数组，再递归（collect-then-recurse）。
// 纯类型语句（`import type …` / `export type …`）在 `verbatimModuleSyntax` 下整句擦除、不进运行时闭包，
// 不计入污染判定（SIG-111：`/shell` 门经类型 import 指向 context 包根，曾被误报为混入 react）。
const TYPE_ONLY_STATEMENT = /\b(?:import|export)\s+type\s+(?:[^;'"]|\n)*?\bfrom\s+["'][^"']+["']/g;

function parseSpecifiers(src) {
  const runtime = src.replace(TYPE_ONLY_STATEMENT, "");
  return [...runtime.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]);
}

function walk(file, seen, trail, hits, taint) {
  if (seen.has(file)) return;
  seen.add(file);
  let src;
  try {
    src = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const spec of parseSpecifiers(src)) {
    if (isTaint(spec, taint)) {
      hits.push({
        spec,
        file: path.relative(ROOT, file),
        trail: trail.map((t) => path.relative(ROOT, t)),
      });
      continue;
    }
    const r = resolveSpec(spec, file);
    if (r) walk(r, seen, [...trail, file], hits, taint);
  }
}

// 受检的门（每扇门一条污染规格）：
//   `.`        —— 平台中立 headless 门（ADR-0049）：禁 web UI 栈；**放行 react**（RN 自带 React）。
//   `./server` —— 服务端运行时目标门（ADR-0083 D4 / ADR-0049 Addendum 2026-07-25）：门后只有
//                 「只能在服务端跑」的面，消费方是 Worker ⇒ 在 web 栈之外**另禁 react**
//                 （这扇门存在的全部理由就是别让 React + zustand 混进 Worker bundle）。
const GATES = [
  { sub: ".", taint: TAINT, why: "web 栈依赖，apps/mobile 将在 Metro 打包时崩" },
  {
    sub: "./server",
    taint: [...TAINT, /^react(\/|$)/],
    why: "react / web 栈依赖，会被打进 Worker bundle（ADR-0083 实测 33KB 误入）",
  },
  //   `./shell` —— 壳非渲染代码的门（ADR-0323 §5 落地注 SIG-111）：web / mobile / desktop 壳的 boot 装配、
  //                事件回调里的纯函数、错误类从这里取；与 `./server` 同规格另禁 react（渲染期派生一律走 `.` 门 hook）。
  {
    sub: "./shell",
    taint: [...TAINT, /^react(\/|$)/, /^cloudflare:/],
    why: "react / web 栈 / Worker 运行时依赖（`./shell` 只给壳的非渲染代码，渲染期派生走 `.` 门 hook，Worker 实现留 `./server`）",
  },
  //   `./extension` —— Chrome MV3 service worker 消费的门（SIGLA-2250）：扩展单独打包、没有 React / DOM 框架 /
  //                    web 栈；H1 资金类名单的纯函数从这里进扩展，执行器经 `./server` 拿同一份。
  { sub: "./extension", taint: TAINT, why: "web 栈依赖，会被打进 Chrome 扩展 bundle" },
];

// 检查所有 contexts/* context 各门的传递闭包纯净（ADR-0049：context 收纯 headless）。
// `.` 门无条件覆盖——已迁到纯 `.` 门的（如 perps，无 `./web`）与未迁的 `.`+`/web` 双门 context
// 都必须 `.` 门传递闭包零 web 栈。不再以「是否声明 `./web`」为门槛（否则纯 headless 化的
// context 反而逃出检查）。`./server` 门按声明与否覆盖（只有确有服务端消费方的 context 才开，YAGNI）。
// 单一事实源 = contexts/* 各包 package.json 的 exports。
const targets = [];
for (const [name, info] of WS) {
  if (!info.dir.split(path.sep).includes("contexts")) continue;
  for (const gate of GATES) {
    const entry = info.exports[gate.sub];
    if (typeof entry === "string") targets.push({ name, info, gate, entry });
  }
}

if (targets.length === 0) {
  console.log("arch-headless-purity: 未发现任何 contexts context 包——跳过。");
  process.exit(0);
}

let failed = false;
for (const { name, info, gate, entry } of targets) {
  const entryFile = path.join(info.dir, entry);
  const hits = [];
  walk(entryFile, new Set(), [], hits, gate.taint);
  const unique = [...new Map(hits.map((h) => [h.spec + h.file, h])).values()];
  if (unique.length === 0) {
    console.log(`✓ ${name} \`${gate.sub}\`門 传递闭包纯净`);
  } else {
    failed = true;
    console.error(`✗ ${name} \`${gate.sub}\`門（${entry}）传递闭包混入${gate.why}：`);
    for (const h of unique) {
      console.error(`    ${h.spec}`);
      console.error(`      <- ${h.file}`);
      console.error(`      trail: ${h.trail.join(" -> ") || "(入口直接 import)"}`);
    }
  }
}

if (failed) {
  console.error(
    "\nADR-0049：`.` 是 apps/web + apps/mobile 共同消费的平台中立门，把 web 栈依赖移出闭包" +
      "（相关 JSX/web 符号挪回壳 apps/web，或重构掉 hook 里的 uikit/DOM 依赖）；" +
      "\nADR-0083 D4：`./server` 是 Worker 消费的服务端门，把 react/UI 依赖移出闭包" +
      "（服务端只该看见 domain 投影 + I/O，别经 barrel 顺带把 headless 拖进来）。",
  );
  process.exit(1);
}
console.log(`\narch-headless-purity: ${targets.length} 扇门全部纯净 ✓`);
