#!/usr/bin/env node
/**
 * metro 单例收敛的构建期闸（SIGLA-716）。
 *
 * `apps/mobile/metro.config.js` 靠 `resolveRequest` 把必须单实例的包（`react-native-css-interop`）的
 * 「非规范副本」重写到唯一副本。失配是静默的：升 Expo SDK / 升依赖 / 改 pnpm 布局后症状是「只有文字不变色」，
 * 与配置毫无字面关联。（`valtio` 收敛随 Reown AppKit 退役，ADR-0182。）
 * 本闸在 Node 里直接加载**真实的** metro 配置，驱动它的 `resolveRequest`，断言：
 *   1. 配置加载得起来——canonicalize 目标 `require.resolve` 得到（解析不到时 metro.config.js 自身抛）；
 *   2. 磁盘上每一份物理副本 + 一份合成的「外来副本」喂进去，出来的 filePath 全部落在**同一份**规范副本，
 *      且该规范副本 = 真正的消费方（nativewind/metro）解析到的那份、文件真实存在；
 *   3. 阴性对照：同样的输入喂给「不做收敛」的 resolver 必须判红——证明本闸咬得动，而不是恒绿。
 * 合成副本让第 2 条在「当前物理上只有一份」（css-interop 在 hoisted 布局下即如此）时仍然量得到重写逻辑。
 *
 * 运行时对等闸：`apps/mobile/src/boot/metroSingletonSelfCheck.ts`（__DEV__ only，数 metro 模块表）。
 * qrcode-styled 的 patch 不在此列：pnpm patch key 带死版本号，升版本即被 pnpm 自己拦住（SIGLA-675）。
 *
 * 用法：node scripts/arch-metro-singletons.mjs
 */
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const MOBILE_ROOT = path.join(REPO_ROOT, "apps/mobile");
const WORKSPACE_GROUPS = ["apps", "contexts", "packages", "tooling"];
const SYNTHETIC_ROOT = path.join(path.sep, "__arch_metro_singletons__");

const mobileRequire = createRequire(path.join(MOBILE_ROOT, "package.json"));

/** 从某个已解析文件向上找到 `name` 的包根（realpath）。 */
function packageRootOf(resolvedFile, name) {
  let dir = path.dirname(resolvedFile);
  while (path.basename(dir) !== name || !existsSync(path.join(dir, "package.json"))) {
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`从 ${resolvedFile} 向上找不到 ${name} 的包根`);
    dir = parent;
  }
  return realpathSync(dir);
}

/** 站在 `consumer` 包里解析 `name`，拿到它实际加载的那份副本。 */
function resolveFrom(consumer, name) {
  const consumerDir = path.dirname(
    mobileRequire.resolve(`${consumer}/package.json`, { paths: [MOBILE_ROOT] }),
  );
  return packageRootOf(mobileRequire.resolve(name, { paths: [consumerDir] }), name);
}

const SINGLETONS = [
  {
    name: "react-native-css-interop",
    probe: "dist/index.js",
    canonicalize: "canonicalizeCssInterop",
    // nativewind/metro 往这份的 .cache 写编译后的 CSS，运行时必须读同一份。
    expectedRoot: () => resolveFrom("nativewind", "react-native-css-interop"),
  },
];

/** 递归扫各 node_modules（含嵌套），收集每个单例包的全部物理副本（realpath 去重）。 */
function findPhysicalCopies(names) {
  const copies = new Map(names.map((name) => [name, new Set()]));
  const seen = new Set();
  const walk = (nodeModulesDir) => {
    if (!existsSync(nodeModulesDir)) return;
    const real = realpathSync(nodeModulesDir);
    if (seen.has(real)) return;
    seen.add(real);
    for (const name of names) {
      const candidate = path.join(real, name);
      if (existsSync(path.join(candidate, "package.json")))
        copies.get(name).add(realpathSync(candidate));
    }
    for (const entry of readdirSync(real, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || !(entry.isDirectory() || entry.isSymbolicLink())) continue;
      const packageDirs = entry.name.startsWith("@")
        ? readdirSync(path.join(real, entry.name)).map((sub) => path.join(real, entry.name, sub))
        : [path.join(real, entry.name)];
      for (const packageDir of packageDirs) walk(path.join(packageDir, "node_modules"));
    }
  };
  walk(path.join(REPO_ROOT, "node_modules"));
  for (const group of WORKSPACE_GROUPS) {
    const groupDir = path.join(REPO_ROOT, group);
    if (!existsSync(groupDir)) continue;
    for (const workspace of readdirSync(groupDir))
      walk(path.join(groupDir, workspace, "node_modules"));
  }
  return copies;
}

/** 把每份副本的 probe 文件当作上游解析结果喂给 resolveRequest，返回违规清单。 */
function checkConvergence(resolveRequest, physicalCopies) {
  const problems = [];
  for (const singleton of SINGLETONS) {
    const expectedRoot = singleton.expectedRoot();
    const expectedFile = path.join(expectedRoot, singleton.probe);
    if (!existsSync(expectedFile)) {
      problems.push(
        `${singleton.name}：规范副本 ${expectedRoot} 缺 ${singleton.probe}（包形态变了，换 probe）`,
      );
      continue;
    }
    const inputs = [
      ...physicalCopies.get(singleton.name),
      path.join(SYNTHETIC_ROOT, "node_modules", singleton.name),
    ];
    for (const copyRoot of inputs) {
      const filePath = path.join(copyRoot, singleton.probe);
      const context = { resolveRequest: () => ({ type: "sourceFile", filePath }) };
      const resolved = resolveRequest(context, singleton.name, "ios");
      if (resolved?.filePath !== expectedFile) {
        problems.push(
          `${singleton.name}：${filePath}\n      → ${resolved?.filePath ?? "(无 filePath)"}\n      期望 ${expectedFile}`,
        );
      }
    }
  }
  return problems;
}

// withNativeWind 按 cwd 解析 input / tailwind.config，必须站在 apps/mobile 里加载配置。
process.chdir(MOBILE_ROOT);
// nativewind/metro 会求值 app.config.ts，读不到 `EXPO_PUBLIC_HL_NETWORK` 即抛（ADR-0303 §2）；本闸与网络无关，按 dev 包的 testnet 变体加载。
process.env.EXPO_PUBLIC_HL_NETWORK ??= "testnet";
const config = mobileRequire("./metro.config.js");
const physicalCopies = findPhysicalCopies(SINGLETONS.map((singleton) => singleton.name));

for (const singleton of SINGLETONS) {
  const copies = [...physicalCopies.get(singleton.name)];
  console.log(`  ${singleton.name}：${copies.length} 份物理副本`);
  for (const copy of copies) console.log(`    ${path.relative(REPO_ROOT, copy)}`);
}

const problems = checkConvergence(config.resolver.resolveRequest, physicalCopies);
const passthrough = (context, moduleName, platform) =>
  context.resolveRequest(context, moduleName, platform);
const controlProblems = checkConvergence(passthrough, physicalCopies);

const toothless = SINGLETONS.filter(
  (singleton) => !controlProblems.some((problem) => problem.startsWith(`${singleton.name}：`)),
);
if (toothless.length > 0) {
  console.error(
    `✗ 阴性对照没红（${toothless.map((s) => s.name).join(" / ")}）：不做收敛的 resolver 也被判绿，本闸已失去咬合力，先修闸。`,
  );
  process.exit(1);
}
if (problems.length > 0) {
  console.error(`✗ metro 单例收敛失配（${problems.length} 处）：`);
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error(
    `修：apps/mobile/metro.config.js 的 ${SINGLETONS.map((s) => s.canonicalize).join(" / ")}` +
      "（规范副本推导 + 重写正则）。🔒 不许用「改 pnpm 布局」当修法。",
  );
  process.exit(1);
}
console.log(
  `✓ metro 单例收敛：${SINGLETONS.map((s) => s.name).join(" / ")} 全部收敛到唯一副本（阴性对照 ${controlProblems.length} 红）`,
);
