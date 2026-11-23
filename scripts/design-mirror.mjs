#!/usr/bin/env node
/**
 * 设计稿镜像闸（ADR-0194）。
 *
 * `design/project/` 是 Sigla Design canvas `project/` 的只读镜像，只由 `design-pull`
 * skill 从 canvas 单向拉取。本闸断言镜像与 `design/canvas.lock.json` 逐字一致：
 * 每个文件 sha256 相同、不多不少。手改镜像、漏拉、拉一半都会红。
 *
 * 用法：
 * 另有版本闸（ADR-0228 决策 4）：本地构建 tooling/design-system，把 bundle.js / bundle.css 与
 * 生成的 Web kit 板逐字比对镜像——uikit / `.card.tsx` 改了却没发布 DS、没 design-pull 即红。
 *
 * 另有 Mobile kit 契约闸（ADR-0228 决策 6）：scripts/design-kit-contract.mjs，kit 板的 data-kit-contract 与
 * apps/mobile/src/ui 的 props 联合类型双向对账（代码有 kit 无 → 红；kit 有代码无 → 输出待跟进清单）。
 *
 * 用法：
 *   node scripts/design-mirror.mjs                       校验（arch:audit 调用）
 *   node scripts/design-mirror.mjs --update --version <v> 拉取后重算 lock（只在 design-pull 流程里跑）
 *   node scripts/design-mirror.mjs --self-test
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 根 package.json 不声明 @sigla/design-system（不加依赖），且 import-x/no-relative-packages 禁静态相对 import：
// 按文件位置动态加载，干净检出下无需 workspace 链接。
const { isGeneratedKitBoard } = await import(
  new URL("../tooling/design-system/src/kit-marker.mjs", import.meta.url).href
);

// Mobile kit 契约对账（ADR-0228 决策 6）：同目录脚本，kit 契约 ⇄ src/ui props
const { checkKitContracts, printReport } = await import("./design-kit-contract.mjs");

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CANVAS_URL = "https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X";

/** 递归列出 `<designDir>/project/` 下全部文件，返回 `project/...` 相对路径（POSIX 分隔）。 */
function listMirror(designDir) {
  const out = [];
  const walk = (rel) => {
    for (const entry of readdirSync(path.join(designDir, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) out.push(child);
    }
  };
  walk("project");
  return out.sort();
}

function sha256Of(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function hashMirror(designDir) {
  return Object.fromEntries(
    listMirror(designDir).map((rel) => [rel, sha256Of(path.join(designDir, rel))]),
  );
}

/** 返回问题清单；空数组即镜像与 lock 一致。 */
function diffMirror(designDir) {
  let lock;
  try {
    lock = JSON.parse(readFileSync(path.join(designDir, "canvas.lock.json"), "utf8"));
  } catch {
    return ["缺 design/canvas.lock.json 或不是合法 JSON"];
  }
  const locked = lock.files ?? {};
  if (Object.keys(locked).length === 0) return ["lock 的 files 为空（空集探针）"];
  let actual;
  try {
    actual = hashMirror(designDir);
  } catch {
    return ["缺 design/project/ 目录"];
  }
  const problems = [];
  for (const [rel, sha] of Object.entries(locked)) {
    if (!(rel in actual)) problems.push(`缺文件：${rel}`);
    else if (actual[rel] !== sha) problems.push(`内容与 lock 不符：${rel}`);
  }
  for (const rel of Object.keys(actual)) {
    if (!(rel in locked)) problems.push(`lock 外的文件：${rel}`);
  }
  return problems;
}

/** 版本闸比对的 DS 组件产物：构建输出 `project/components/` ⇔ 镜像 `project/ds/berth/components/` */
const DS_COMPONENT_FILES = ["bundle.js", "bundle.css"];

// 品牌改名过渡（ADR-0304 修订）：canvas 与镜像随 SIGLA-2419 才更名，在那之前镜像比本地构建只差品牌名。
// 构建产物 = 镜像经 codemod 同一映射后的结果即视为同版；SIGLA-2419 拉回 sigla 版镜像后删掉 renameBrand 这一支。
const { renameBrand } = await import(new URL("./brand-rename.mjs", import.meta.url).href);

const sameBytes = (built, mirror) => {
  const builtBytes = readFileSync(built);
  const mirrorBytes = readFileSync(mirror);
  return (
    builtBytes.equals(mirrorBytes) ||
    builtBytes.toString("utf8") === renameBrand(mirrorBytes.toString("utf8"))
  );
};

/**
 * 版本闸（ADR-0228 决策 4）：`builtDir` 是本地构建的输出根（含 `project/` 与 `canvas/`），
 * 与镜像逐字比对 DS bundle 与生成的 Web kit 板。返回问题清单。
 */
function diffBuilt(designDir, builtDir) {
  const problems = [];
  const mirrorComponents = path.join(designDir, "project/ds/berth/components");
  for (const file of DS_COMPONENT_FILES) {
    const built = path.join(builtDir, "project/components", file);
    const mirror = path.join(mirrorComponents, file);
    if (!existsSync(mirror)) problems.push(`DS bundle 镜像缺 ds/berth/components/${file}`);
    else if (!sameBytes(built, mirror))
      problems.push(`DS bundle 过期：ds/berth/components/${file} 与本地构建不一致`);
  }
  const canvasDir = path.join(builtDir, "canvas");
  const builtBoards = readdirSync(canvasDir).filter(
    (f) => isGeneratedKitBoard(f) && f.endsWith(".dc.html"),
  );
  for (const file of builtBoards) {
    const mirror = path.join(designDir, "project", file);
    if (!existsSync(mirror)) problems.push(`Web kit 板镜像缺 ${file}`);
    else if (!sameBytes(path.join(canvasDir, file), mirror))
      problems.push(`Web kit 板过期：${file} 与本地构建不一致`);
  }
  const mirrored = readdirSync(path.join(designDir, "project")).filter(
    (f) => isGeneratedKitBoard(f) && f.endsWith(".dc.html"),
  );
  for (const file of mirrored) {
    if (!builtBoards.includes(file)) problems.push(`Web kit 板镜像多出 ${file}（生成器已不产出）`);
  }
  return problems;
}

/** 构建到临时目录并比对；构建本身失败也算红（带构建输出）。 */
function checkBuilt(designDir) {
  const out = mkdtempSync(path.join(tmpdir(), "design-built-"));
  try {
    const build = spawnSync(
      "pnpm",
      ["--filter", "@sigla/design-system", "build", "--", "--out", out],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    if (build.status !== 0)
      return [`tooling/design-system 构建失败，无法比对：\n${build.stderr || build.stdout}`];
    return diffBuilt(designDir, out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

// Mobile kit 生成器产出的板：组件 Mobile<Name> + 示例板 mobile-kit-*（主题开关板 mobile-kit-theme-* 是手画的，不归生成器）
const isGeneratedMobileBoard = (f) =>
  /^Mobile[A-Z]\w*\.dc\.html$/.test(f) || /^mobile-kit-(?!theme-)[a-z-]+\.dc\.html$/.test(f);

/**
 * Mobile kit 生成器闸：gen_kit / gen_showcase 生成到临时目录，与镜像逐字比对。
 * 生成器崩溃（如 App 侧 iconName / TabsLayout 改了而生成器没跟上）或输出漂移都算红——
 * 否则坏掉的生成器会一直潜伏到下一次有人改 kit 才暴露。
 */
function checkMobileKit(designDir) {
  const out = mkdtempSync(path.join(tmpdir(), "design-mobile-kit-"));
  const project = path.join(out, "project");
  mkdirSync(project);
  try {
    for (const gen of ["gen_kit.py", "gen_showcase.py"]) {
      const run = spawnSync("python3", ["-I", `tooling/design-canvas/src/${gen}`, project], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      });
      if (run.status !== 0)
        return [`tooling/design-canvas/src/${gen} 运行失败：\n${run.stderr || run.stdout}`];
    }
    const problems = [];
    const built = readdirSync(project).filter(isGeneratedMobileBoard);
    for (const file of built) {
      const mirror = path.join(designDir, "project", file);
      if (!existsSync(mirror)) problems.push(`Mobile kit 板镜像缺 ${file}`);
      else if (!sameBytes(path.join(project, file), mirror))
        problems.push(`Mobile kit 板与生成器输出不一致：${file}`);
    }
    for (const file of readdirSync(path.join(designDir, "project")).filter(
      isGeneratedMobileBoard,
    )) {
      if (!built.includes(file)) problems.push(`Mobile kit 板镜像多出 ${file}（生成器已不产出）`);
    }
    return problems;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

function writeLock(designDir, version) {
  const lock = { canvas: CANVAS_URL, version, files: hashMirror(designDir) };
  writeFileSync(path.join(designDir, "canvas.lock.json"), `${JSON.stringify(lock, null, 2)}\n`);
  return lock;
}

function selfTest() {
  const dir = mkdtempSync(path.join(tmpdir(), "design-mirror-"));
  const put = (rel, text) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  };
  const cases = [];
  try {
    cases.push(["无 lock 必红", diffMirror(dir).length > 0]);
    put("project/a.dc.html", "a");
    put("project/ds/b.css", "b");
    writeLock(dir, "v1");
    cases.push(["刚写的 lock 必绿", diffMirror(dir).length === 0]);
    put("project/a.dc.html", "a-手改");
    cases.push(["手改文件必红", diffMirror(dir).some((p) => p.includes("不符"))]);
    put("project/a.dc.html", "a");
    put("project/extra.dc.html", "x");
    cases.push(["lock 外多出文件必红", diffMirror(dir).some((p) => p.includes("lock 外"))]);
    rmSync(path.join(dir, "project/extra.dc.html"));
    rmSync(path.join(dir, "project/ds/b.css"));
    cases.push(["缺文件必红", diffMirror(dir).some((p) => p.includes("缺文件"))]);
    writeFileSync(path.join(dir, "canvas.lock.json"), JSON.stringify({ files: {} }));
    cases.push(["空 lock 必红", diffMirror(dir).some((p) => p.includes("空集"))]);

    // 版本闸：造一份「构建输出」与镜像比
    const built = path.join(dir, "built");
    const putBuilt = (rel, text) => {
      mkdirSync(path.dirname(path.join(built, rel)), { recursive: true });
      writeFileSync(path.join(built, rel), text);
    };
    const kit = (name, text) => {
      putBuilt(`canvas/${name}`, text);
      put(`project/${name}`, text);
    };
    for (const f of DS_COMPONENT_FILES) {
      putBuilt(`project/components/${f}`, f);
      put(`project/ds/berth/components/${f}`, f);
    }
    kit("web-kit-actions.dc.html", "k");
    put("project/web-kit-theme.dc.html", "手写板不比对");
    cases.push(["版本闸：构建与镜像一致必绿", diffBuilt(dir, built).length === 0]);
    put("project/ds/berth/components/bundle.css", "旧");
    cases.push([
      "版本闸：DS bundle 过期必红",
      diffBuilt(dir, built).some((p) => p.includes("DS bundle 过期")),
    ]);
    put("project/ds/berth/components/bundle.css", "bundle.css");
    put("project/web-kit-actions.dc.html", "旧");
    cases.push([
      "版本闸：Web kit 板过期必红",
      diffBuilt(dir, built).some((p) => p.includes("板过期")),
    ]);
    put("project/web-kit-actions.dc.html", "k");
    rmSync(path.join(dir, "project/web-kit-actions.dc.html"));
    cases.push(["版本闸：镜像缺板必红", diffBuilt(dir, built).some((p) => p.includes("镜像缺"))]);
    put("project/web-kit-actions.dc.html", "k");
    put("project/web-kit-gone.dc.html", "x");
    cases.push(["版本闸：镜像多出孤板必红", diffBuilt(dir, built).some((p) => p.includes("多出"))]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  let failed = 0;
  for (const [name, ok] of cases) {
    if (!ok) failed++;
    console.log(`${ok ? "✅" : "❌"} ${name}`);
  }
  if (failed > 0) {
    console.error(`\n${failed} 条 self-test 失败`);
    process.exit(1);
  }
  console.log("\nself-test 全通过");
}

function check() {
  const designDir = path.join(REPO_ROOT, "design");
  const problems = diffMirror(designDir);
  if (problems.length > 0) {
    console.error("❌ 设计稿镜像 design/ 与 canvas.lock.json 不一致：\n");
    for (const p of problems) console.error(`  ${p}`);
    console.error("\ndesign/ 只能从 canvas 单向拉取，不能手改（ADR-0194）。");
    console.error("改稿去 canvas 改，然后用 design-pull skill 整体重拉，再跑：");
    console.error("  pnpm design:lock --version <canvas version>");
    process.exit(1);
  }
  const stale = checkBuilt(designDir);
  if (stale.length > 0) {
    console.error(
      "❌ 设计稿镜像落后于代码（uikit / *.card.tsx 与 canvas 上的 DS 不是同一版本）：\n",
    );
    for (const p of stale) console.error(`  ${p}`);
    console.error("\n修法：按 design-edit 流程把 DS（bundle 与 Web kit 板）发布到 canvas，");
    console.error(
      "再用 design-pull skill 整体重拉并 `pnpm design:lock --version <v>`（ADR-0228 决策 4）。",
    );
    process.exit(1);
  }
  const mobileKit = checkMobileKit(designDir);
  if (mobileKit.length > 0) {
    console.error("❌ Mobile kit 生成器与镜像不一致：\n");
    for (const p of mobileKit) console.error(`  ${p}`);
    console.error(
      "\n修法：先修 tooling/design-canvas/src/gen_kit.py / gen_showcase.py 让它跑通且输出符合预期，",
    );
    console.error("按 design-edit 流程把重新生成的 kit 板发布到 canvas，再 design-pull。");
    process.exit(1);
  }
  const kit = checkKitContracts(path.join(designDir, "project"));
  printReport(kit);
  if (kit.red.length > 0) process.exit(1);
  const lock = JSON.parse(readFileSync(path.join(designDir, "canvas.lock.json"), "utf8"));
  console.log(
    `✅ 设计稿镜像与 lock 一致（${Object.keys(lock.files).length} 个文件，canvas version ${lock.version}），DS bundle 与 Web kit 板同代码版本，Mobile kit 契约与 src/ui props 对账通过`,
  );
}

const args = process.argv.slice(2);
if (args.includes("--self-test")) selfTest();
else if (args.includes("--update")) {
  const version = args[args.indexOf("--version") + 1];
  if (!args.includes("--version") || !version || version.startsWith("--")) {
    console.error(
      "用法：pnpm design:lock --version <canvas version>（取自 Artifact read 结果的 from version）",
    );
    process.exit(1);
  }
  const lock = writeLock(path.join(REPO_ROOT, "design"), version);
  console.log(
    `✅ 已重算 design/canvas.lock.json（${Object.keys(lock.files).length} 个文件，version ${version}）`,
  );
} else check();
