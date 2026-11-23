#!/usr/bin/env node
// Context 四层层根直挂文件 ≤10（ADR-0102）。存量已清零，任何超限即红，没有 baseline 档位。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTEXTS_ROOT = path.join(ROOT, "contexts");
const LAYERS = ["domain", "application", "infrastructure", "headless"];
const MAX_FILES = 10;
const SOURCE_RE = /\.tsx?$/;
const GATE_FILES = new Set(["index.ts", "index.tsx", "server.ts", "testing.ts"]);

export function layerRootCount(directory) {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        SOURCE_RE.test(entry.name) &&
        !/\.(?:test|spec)\.tsx?$/.test(entry.name) &&
        !entry.name.endsWith(".d.ts") &&
        !GATE_FILES.has(entry.name),
    ).length;
}

export function scan(contextsRoot = CONTEXTS_ROOT) {
  if (!fs.existsSync(contextsRoot)) return { checked: 0, offenders: {} };
  const offenders = {};
  let checked = 0;
  for (const context of fs.readdirSync(contextsRoot, { withFileTypes: true })) {
    if (!context.isDirectory()) continue;
    for (const layer of LAYERS) {
      const directory = path.join(contextsRoot, context.name, "src", layer);
      if (!fs.existsSync(directory)) continue;
      checked++;
      const count = layerRootCount(directory);
      if (count > MAX_FILES) offenders[path.relative(ROOT, directory)] = count;
    }
  }
  return { checked, offenders };
}

function runSelfTest() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sigla-layer-root-"));
  try {
    const layer = path.join(fixtureRoot, "alpha", "src", "domain");
    fs.mkdirSync(layer, { recursive: true });
    for (let index = 0; index < 11; index++) {
      fs.writeFileSync(path.join(layer, `Entity${index}.ts`), "export {};\n");
    }
    for (const ignored of ["index.ts", "server.ts", "testing.ts", "Entity.test.ts", "types.d.ts"]) {
      fs.writeFileSync(path.join(layer, ignored), "export {};\n");
    }

    const fixture = scan(fixtureRoot);
    const empty = scan(path.join(fixtureRoot, "empty"));
    const [fixtureDirectory] = Object.keys(fixture.offenders);
    fs.rmSync(path.join(layer, "Entity10.ts"));
    const atLimit = scan(fixtureRoot);
    if (
      fixture.checked !== 1 ||
      fixture.offenders[fixtureDirectory] !== 11 ||
      empty.checked !== 0 ||
      atLimit.checked !== 1 ||
      Object.keys(atLimit.offenders).length !== 0
    ) {
      throw new Error("层根扫描 / 豁免 / 上限边界 / 空集 fixture 判定错误");
    }
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
  process.stdout.write("✓ context 层根自测：超限 / 豁免 / 上限边界 / 空集均命中\n");
}

if (process.argv.includes("--self-test")) {
  runSelfTest();
} else {
  const { checked, offenders } = scan();
  if (checked === 0) {
    console.error("context 四层扫描为空：层根闸已失活");
    process.exit(1);
  }
  const entries = Object.entries(offenders);
  if (entries.length > 0) {
    console.error(
      `context 层根审计失败：\n${entries
        .map(([directory, count]) => `- ${directory}：直挂 ${count}（上限 ${MAX_FILES}）`)
        .join("\n")}`,
    );
    console.error(
      [
        "",
        `规则：context 包的 domain / application / infrastructure / headless 四层，每层根直挂生产文件 ≤ ${MAX_FILES}（index / server / testing 三道门豁免）。`,
        "修法：按战术角色切二级桶，例如 domain/entities/、domain/calculators/、infrastructure/gamma/；桶名照该 context 已有的命名，别新造一套。",
        "为什么：层根是找代码的第一跳，铺平了就退化成抽屉。见 ADR-0102 与 ARCHITECTURE.md「context 包的形状」。",
      ].join("\n"),
    );
    process.exit(1);
  }
  process.stdout.write(`✓ context 层根：扫描 ${checked} 层，均 ≤ ${MAX_FILES}\n`);
}
