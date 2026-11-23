#!/usr/bin/env node
// arch-dir-shape.mjs — 壳目录「区块根抽屉回潮 + 单层欠结构化」探针（两壳装配层 + apps/server）。
//
// 为什么 ESLint 干不了这件事：ESLint 是 **per-file** 的，它永远看不见「这个目录有多少文件」
// 「这个文件被哪几个面消费」这类**目录级事实**。同 scripts/arch-headless-purity.mjs 的存在理由
// （那条要做传递闭包，ESLint 也做不到）。
//
// 守什么：package by feature 下，区块根（如 pages/prediction/）只该住**真跨面共享件**。
// 一个只被单个面消费的文件躺在根上 = 抽屉正在回潮——pages/prediction 上一次就是这么从
// 「几个共享件」长成 53 文件平铺的（每轮特性各加几个到根，每次都局部合理）。
// 判据是**扇入面数**不是文件数阈值，故无需拍脑袋定阈值（单层文件数阈值待 ticket 02 定档后再加）。
//
// 用法：node scripts/arch-dir-shape.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 容器/worktree 友好：相对锚定仓库根，禁 git rev-parse（见 memory harness-scope-registry）。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * 被扫描的根：其直接子目录 = 区块，区块内子目录 = 面。与 eslint-rules/package-by-feature.mjs 同源语义。
 *
 * 前两条是两壳的装配层（pages / screens）。第三条 `apps/server/src` 是服务端壳（ADR-0083 D1）——
 * 它没有「页面」，但目录形态同构（`routes/<面>/`），且同样会长抽屉：本仓的 server 面只会继续变大
 * （0083 立项理由），把它留在探针视野外 = 重演 pages/prediction 那条「每轮各加几个、53 文件才发现」的路。
 */
const SCANNED_ROOTS = ["apps/web/src/pages", "apps/mobile/src/screens", "apps/server/src"];

const SOURCE_RE = /\.tsx?$/;

/**
 * 只跑「单层欠结构化」这一条的根（不跑区块根抽屉分析）。
 *
 * 为什么分成两份根：抽屉分析的判据是**扇入面数**，它依赖「区块 / 面」这套壳装配层语义
 * （区块根 = 最近共同祖先）。context 包没有面，它的分层是 domain/application/infrastructure/headless，
 * 由 `arch:context-layer-root` 另管层根直挂数。**单层文件数**则是与语义无关的纯规模事实，
 * 对两边同样成立——contexts 留在视野外的代价实测是 8 个目录超阈值、最深的一处 50 文件平铺
 * （perps/src/headless/hooks），恰好卡在层根闸（只管层根直挂）与本闸（当时只扫壳）的缝里。
 *
 * 动态枚举而非硬编码 11 个包名：新开 context 自动进视野，不需要有人记得回来改这份清单。
 */
const LEVEL_ONLY_ROOTS = fs
  .readdirSync(path.join(ROOT, "contexts"), { withFileTypes: true })
  .filter((e) => e.isDirectory() && !e.name.startsWith("."))
  .map((e) => `contexts/${e.name}/src`);

const isTest = (f) => /\.(test|spec)\.tsx?$/.test(f);
const isSource = (f) => SOURCE_RE.test(f) && !isTest(f) && !f.endsWith(".d.ts");

/** 被扫描根 → 它所属壳的根（`apps/web/src/pages` → `apps/web`）。入口引用可能在 src/ 之外。 */
function shellRootOf(scannedRoot) {
  const [apps, shell] = scannedRoot.split("/");
  return path.join(ROOT, apps, shell);
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full));
    else if (isSource(e.name)) out.push(full);
  }
  return out;
}

/** 抽出一个文件里的全部相对 import 说明符（含静态 / 动态 / re-export）。 */
function relativeSpecifiers(file) {
  const src = fs.readFileSync(file, "utf8");
  const specs = [];
  // ⚠️ 动态 import 必须一并抓：本仓 PredictionPage 用 lazy(() => import("./facet/X"))，
  // 重构期只 grep 静态 `from "..."` 完全漏掉。同 eslint 规则里的同一条教训。
  for (const re of [/from\s+["'](\.[^"']*)["']/g, /import\(\s*["'](\.[^"']*)["']\s*\)/g]) {
    let m;
    while ((m = re.exec(src)) !== null) specs.push(m[1]);
  }
  return specs;
}

/** 把相对说明符解析成实际文件路径（补 .ts/.tsx/index）；解析不到返回 null。 */
function resolveSpec(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  for (const cand of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
}

/**
 * 单层文件数上限。超过 = 这一层欠结构化，该按域/面再分。
 *
 * 定档依据（2026-07-20 实测装配层分布）：39（screens/trade）· 24（trade/positions）·
 * 17（vaults）· 14 · 13 · 13 · 13。**17→24→39 之间有真实断层**，20 落在断层里——
 * 不是为了放过谁挑的数字。今天它只命中 39 与 24 两处，两处都确实欠结构化。
 *
 * ⚠️ 用「**直接子文件数**」而非「叶目录文件数」：后者有规避口——随便建一个
 * 子目录（如 positions/testing/）就不再是叶目录，24 个平铺文件全部隐身。
 */
const MAX_FILES_PER_LEVEL = 20;

/**
 * 清单型目录豁免：目录本身就是一份**平铺清单**而非子域集合，硬切二级桶等于为了闸造结构。
 *
 * 判据（两条同时成立才算）：① 目录内条目彼此**平级、无子域**——读模型 entity 是每个一个投影、
 * 纯 calculator 是每个一条 HL 公式（ADR-0009），它们之间没有「谁属于谁」的层级；
 * ② 分桶后的桶名只能是**同义反复**（把 Position.ts 放进 position/）或**臆造子域**。
 * 反例：`prediction/domain/calculators` 实测能干净地按 browse / game / order / account 分开
 * ——它有真子域，所以不在此列，照分。
 *
 * ⚠️ 豁免**不是无限额度**：清单目录仍受 `cap` 硬顶。没有 cap 的豁免＝白条，
 * 那条目录会一路涨到 50（本仓 headless/hooks 就是这么长起来的），闸等于不存在。
 * 想加一条：写进这里 + 附理由，改动走 review——比目录里丢个标记文件贵，是故意的。
 */
const CATALOGUE_DIRS = new Map([
  [
    "contexts/perps/src/domain/entities",
    { cap: 30, why: "读模型 entity = 逐个投影的平级清单（ADR-0009），无子域可分" },
  ],
  [
    "contexts/perps/src/domain/calculators",
    { cap: 30, why: "纯 calculator = 逐条镜像 HL 公式的平级清单（ADR-0009），无子域可分" },
  ],
  [
    "contexts/social/src/infrastructure/sqlite/group/schema",
    {
      cap: 40,
      why: "群 DO SQLite schema 版本 = 只增不改的平级版本清单（ADR-0188 §2.7，doMigrations 快照闸守），按版本号分桶是同义反复（SIGLA-2329 加到 v21）",
    },
  ],
]);

/** 该目录的单层上限：清单目录用它自己的 cap，其余用全局阈值。 */
const capOf = (relDir) => CATALOGUE_DIRS.get(relDir)?.cap ?? MAX_FILES_PER_LEVEL;

const findings = [];
const flatDirs = [];
/** 区块根绝对路径 → 该根上「真跨面共享件」的文件名集合（被单层计数豁免，见 scanLevels）。 */
const crossFaceShared = new Map();
let blocksChecked = 0;
let rootFilesChecked = 0;
let levelsChecked = 0;

/**
 * 单层欠结构化扫描：被扫描根内任一目录的直接子文件数超阈值即记。
 *
 * 🔴 **区块根这一层减去真跨面共享件再比阈值**（SIGLA-285 裁决）：`no-sibling-face-import`
 * 明令「共享件须上提到最近共同祖先」，对被 ≥2 个面消费的文件来说那个祖先**就是区块根**——
 * 挪进任何子目录都会让它变成一个「面」，兄弟面引它当场 error。两条规则原样叠加时，
 * `pages/trade` 的 22 个根文件（抽屉检查全绿）无路可走，只能冻进 baseline。
 * 扇入面数由下面的抽屉检查现算，这里直接复用，不引入第二套判据。
 *
 * 削掉的是「真共享件也算膨胀」那部分拦截力；真正的回潮（单面件躺根上）仍由抽屉检查全额拦。
 */
function scanLevels(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const exempt = crossFaceShared.get(dir) ?? new Set();
  const direct = entries.filter(
    (e) => e.isFile() && isSource(e.name) && !exempt.has(e.name),
  ).length;
  levelsChecked++;
  const rel = path.relative(ROOT, dir);
  if (direct > capOf(rel)) {
    flatDirs.push({ dir: rel, count: direct, cap: capOf(rel) });
  }
  for (const e of entries) {
    if (!e.isDirectory() || e.name === "node_modules" || e.name.startsWith(".")) continue;
    scanLevels(path.join(dir, e.name));
  }
}

for (const scannedRoot of SCANNED_ROOTS) {
  const absRoot = path.join(ROOT, scannedRoot);
  if (!fs.existsSync(absRoot)) continue;

  for (const blockName of fs.readdirSync(absRoot)) {
    const blockDir = path.join(absRoot, blockName);
    if (!fs.statSync(blockDir).isDirectory()) continue;

    const entries = fs.readdirSync(blockDir, { withFileTypes: true });
    const faces = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    // 无面的小区块（全平铺）不在本探针职责内——小目录平铺本就是对的，
    // 规模问题由 ticket 02 的单层文件数阈值管，不由本条管。
    if (faces.length === 0) continue;
    blocksChecked++;

    const rootFiles = entries.filter((e) => e.isFile() && isSource(e.name)).map((e) => e.name);
    if (rootFiles.length === 0) continue;

    // 建「区块内每个文件 → 它引用的文件」的图。
    const blockFiles = walk(blockDir);
    const consumersOf = new Map(); // 目标绝对路径 → Set<消费者所属面 | "«root»">
    for (const file of blockFiles) {
      const rel = path.relative(blockDir, file).split(path.sep);
      const consumerFace = rel.length > 1 ? rel[0] : "«root»";
      for (const spec of relativeSpecifiers(file)) {
        const target = resolveSpec(file, spec);
        if (!target) continue;
        if (!consumersOf.has(target)) consumersOf.set(target, new Set());
        consumersOf.get(target).add(consumerFace);
      }
    }

    // 区块外的消费者（路由等）——有就说明是入口件，不算抽屉。
    // ⚠️ 扫描根必须是**整个壳**不是 src/：mobile 的 Expo Router 路由住在 apps/mobile/app/，
    // 在 src/ 之外（`app/chart.tsx` re-export `../src/screens/trade/chart/ChartScreen`）。
    // 只扫 src/ 会把入口屏误报成 dead code——本探针初版就栽在这里。
    const outsideRefs = new Set();
    for (const file of walk(shellRootOf(scannedRoot))) {
      if (file.startsWith(blockDir + path.sep)) continue;
      const src = fs.readFileSync(file, "utf8");
      for (const name of rootFiles) {
        const stem = name.replace(SOURCE_RE, "");
        // barrel 被写作 `@/pages/funding`（无 /index 后缀），故 index 额外匹配区块名本身。
        const needles =
          stem === "index"
            ? [`/${blockName}"`, `/${blockName}'`]
            : [`/${blockName}/${stem}"`, `/${blockName}/${stem}'`];
        if (needles.some((n) => src.includes(n))) outsideRefs.add(name);
      }
    }

    for (const name of rootFiles) {
      rootFilesChecked++;
      const abs = path.join(blockDir, name);
      const consumers = consumersOf.get(abs) ?? new Set();

      // «root» 不是面：先剥掉再数扇入。否则「被 2 个面 + 根共享件」同时消费的真跨面件
      // 会在下面那行 continue 掉、进不了豁免——而 no-sibling-face-import 又不许它离开根。
      // ⚠️ 跨面豁免须先于「区块外入口件」判：同时被区块外引用的跨面件（如
      // trade/useWriteReceiptPresenter 又被 explore/earn 消费）照样只能住区块根，不该因此计入单层文件数。
      const faceConsumers = [...consumers].filter((face) => face !== "«root»");
      if (faceConsumers.length >= 2) {
        // 真跨面共享件 ✓——它待在区块根是架构要求的落点，故也不计入单层文件数。
        if (!crossFaceShared.has(blockDir)) crossFaceShared.set(blockDir, new Set());
        crossFaceShared.get(blockDir).add(name);
        continue;
      }
      if (outsideRefs.has(name)) continue; // 区块外入口件
      if (consumers.has("«root»")) continue; // 被其他根级共享件消费，属根层内部

      findings.push({
        file: path.relative(ROOT, abs),
        faces: faceConsumers,
      });
    }
  }
}

// 单层欠结构化——**对全部区块生效，包括零子目录的**。这一条封的正是
// 「新区块出生即平铺」那个决口：抽屉回潮那条只查已分面区块的根，
// 一个从没分过面的区块（实测 11 文件 0 拦截）它完全看不见。
// ⚠️ 必须跑在上面的扇入分析之后：它要拿 `crossFaceShared` 做区块根豁免。
// `LEVEL_ONLY_ROOTS`（各 context 的 src/）只吃这一条——理由见其声明处。
for (const scannedRoot of [...SCANNED_ROOTS, ...LEVEL_ONLY_ROOTS]) {
  const absRoot = path.join(ROOT, scannedRoot);
  if (fs.existsSync(absRoot)) scanLevels(absRoot);
}

// ── 硬失败：存量已清零（ADR-0102 迁移关账），任何根抽屉 / 平铺目录即红，没有「先欠着」档位 ──
if (flatDirs.length > 0) {
  console.error(`\n❌ 单层欠结构化：以下目录一层里堆的文件数超过了它的上限。\n`);
  for (const { dir: d, count: n } of flatDirs)
    console.error(
      `  ${d}\n    ${n} 个文件平铺在同一层（上限 ${capOf(d)}${
        CATALOGUE_DIRS.has(d) ? "，清单目录豁免额度" : ""
      }） → ${d.startsWith("contexts/") ? "该切二级战术桶（ADR-0007）" : "该按域/面再分"}`,
    );
  console.error(
    "\n一层塞不下就该分域——pages/prediction 就是每轮各加几个、每次都局部合理，\n" +
      "累积到 53 个才发现的。落点判据见同区块 AGENTS.md「新文件落哪」。\n",
  );
  process.exit(1);
}

if (findings.length > 0) {
  console.error("\n❌ 区块根抽屉回潮：以下文件躺在装配区块根上，却不是跨面共享件。\n");
  for (const f of findings) {
    const where =
      f.faces.length === 0
        ? "区块内外都无人消费（dead code？）"
        : `只被 \`${f.faces[0]}/\` 一个面消费 → 应下沉进 \`${f.faces[0]}/\``;
    console.error(`  ${f.file}\n    ${where}`);
  }
  console.error(
    "\n区块根只该住**真跨面共享件**（≥2 个面消费）。单面件放根 = 抽屉回潮——\n" +
      "pages/prediction 上一次就是这么从几个共享件长成 53 文件平铺的（每轮各加几个，每次都局部合理）。\n" +
      "落点判据见同区块 AGENTS.md「新文件落哪」。\n",
  );
  process.exit(1);
}

console.log(
  `✅ 壳目录形态 OK：${blocksChecked} 个分面区块 / ${rootFilesChecked} 个根级文件 / ` +
    `${levelsChecked} 层目录（单层上限 ${MAX_FILES_PER_LEVEL}，` +
    `另有 ${CATALOGUE_DIRS.size} 处清单目录用更高 cap），零根抽屉、零平铺目录。`,
);
