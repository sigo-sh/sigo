#!/usr/bin/env node
/**
 * mobile 原生依赖准入登记闸（ADR-0126 决策 2 · ADR-0177 决策 7 · SIGLA-1490）。
 *
 * 守 `apps/mobile/dependency-admissions.jsonc` 里**非 npm** 条目（cargo / gradle / cocoapods / build-tool）
 * 与 `apps/mobile/modules/*` 原生构建清单的双向一致——npm 条目 × Expo 矩阵归 SIGLA-627 的 expo-matrix-guard，本闸不碰。
 *
 *   1. 构建清单里的每个直接依赖都有登记：
 *      cargo 取 Cargo.lock 根包的 dependencies（构建一律 `--locked`，lock 即权威；target 专属表 / 点号表都在里面）、
 *      android/build.gradle 的依赖配置（解析不了的写法直接报红）、ios/*.podspec 的 `s.dependency`。
 *   2. 每条登记仍在构建清单里（防表随依赖一起烂掉），且版本线一致：
 *      cargo 对根包实际解析的版本、gradle 对声明版本、build-tool 对 `declaredIn` 每份文件（按词边界匹配）。
 *   3. 已进构建清单的条目必须 `admitted`：判据 ①～⑤ 逐条举证（`evidence`）+ 官方源 + 复核触发条件。
 *      `reserved` 只留给 ADR 已裁定、尚未落进构建清单的依赖。同一依赖不得登记两次。
 *
 * 🔒 不设豁免白名单（ADR-0126 决策 2）。
 *
 * 用法：node scripts/native-dependency-admissions.mjs [--self-test]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY = "apps/mobile/dependency-admissions.jsonc";
const MODULES_DIR = "apps/mobile/modules";

const NATIVE_ECOSYSTEMS = new Set(["cargo", "gradle", "cocoapods", "build-tool"]);
// ADR-0126 决策 1 的判据 ①～⑤（⑥ 三态由 tier 表达）
const EVIDENCE_KEYS = ["newArch", "prebuild", "parity", "maintenance", "exit"];
// Expo Module 的 podspec 必然依赖它：随 npm 包 expo-modules-core 进来（Expo 矩阵 ①态），归 npm 那一侧，不是本闸的生态
const EXPO_MODULE_PODS = new Set(["ExpoModulesCore"]);
// 进产物的 gradle 依赖配置（test* 不进产物，不在此列）
const GRADLE_CONFIGURATIONS = [
  "implementation",
  "api",
  "runtimeOnly",
  "compileOnly",
  "kapt",
  "ksp",
  "annotationProcessor",
];

/** 逐字符扫 JSONC：注释一律丢弃、字符串原样保留；其余字符由 `keep(text, i)` 决定去留。 */
function scanJsonc(text, keep) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "\\") out += text[++i] ?? "";
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new SyntaxError(`JSONC：第 ${i} 字符处的 /* 注释没有闭合`);
      i = end + 1;
    } else if (keep(text, i)) out += ch;
  }
  return out;
}

/** JSONC → JSON：去注释与尾逗号，两步都不碰字符串内容。 */
export function parseJsonc(text) {
  const noComments = scanJsonc(text, () => true);
  const noTrailingCommas = scanJsonc(
    noComments,
    (s, i) => s[i] !== "," || !/^\s*[\]}]/.test(s.slice(i + 1)),
  );
  return JSON.parse(noTrailingCommas);
}

/** Cargo.toml `[package]` 的 name。 */
export function cargoPackageName(toml) {
  return /^\[package\][^[]*?^name = "([^"]+)"/ms.exec(toml)?.[1] ?? null;
}

/**
 * Cargo.lock → { direct: Map<crate, version[]>, rootFound }。
 * direct = 根包 dependencies 列出的全部直接依赖（含 build / target 专属）及其实际解析版本：
 * 同名多版本时 lock 写成 `"name version"`，按它取；否则取该 crate 唯一的锁定版本。
 */
export function cargoDirectDependencies(lock, rootPackage) {
  const versions = new Map();
  let rootDeps = null;
  for (const block of lock.split("[[package]]").slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    if (!name || !version) continue;
    versions.set(name, [...(versions.get(name) ?? []), version]);
    if (name === rootPackage) {
      const list = /^dependencies = \[([^\]]*)\]/m.exec(block)?.[1] ?? "";
      rootDeps = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    }
  }
  const direct = new Map();
  for (const dep of rootDeps ?? []) {
    const [name, version] = dep.split(" ");
    direct.set(name, version ? [version] : (versions.get(name) ?? []));
  }
  return { direct, rootFound: rootDeps !== null };
}

/** build.gradle → { deps: Map<group:artifact, version>, unparsed: string[] }。只认 `"g:a:v"` 字面量。 */
export function gradleDependencies(gradle) {
  const deps = new Map();
  const unparsed = [];
  const conf = GRADLE_CONFIGURATIONS.join("|");
  for (const raw of gradle.split("\n")) {
    const line = raw.trim();
    if (!new RegExp(`^(?:${conf})\\b`).test(line)) continue;
    const m = new RegExp(`^(?:${conf})\\s*\\(?\\s*["']([^:"']+):([^:"']+):([^"']+)["']`).exec(line);
    if (m) deps.set(`${m[1]}:${m[2]}`, m[3]);
    else unparsed.push(line);
  }
  return { deps, unparsed };
}

/** podspec 里 `s.dependency 'Name'` 的 pod 名。 */
export function podDependencies(podspec) {
  return [...podspec.matchAll(/^\s*\w+\.dependency\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
}

/** 登记版本线的数字前缀：「0.13」「1.x（…）」「5.17.0@aar」→ "0.13" / "1" / "5.17.0"。 */
export function versionLine(version) {
  return /^\d+(?:\.\d+)*/.exec(String(version ?? ""))?.[0] ?? null;
}

const onLine = (locked, line) => locked === line || locked.startsWith(`${line}.`);
// 版本按词边界出现（1.99.1 不匹配 1.99.10 / 11.99.1）
const mentionsVersion = (source, version) =>
  new RegExp(`(?<![\\d.])${version.replaceAll(".", "\\.")}(?![\\d.])`).test(source);

/**
 * 纯函数审计：输入登记表与各模块构建清单文本，返回违规列表（空 = 绿）。
 * @param {{
 *   registry: object[],
 *   modules: { name: string, cargoToml?: string, cargoLock?: string, gradle?: string, podspec?: string }[],
 *   files: Record<string, string>,
 * }} input
 */
export function audit({ registry, modules, files }) {
  const errors = [];
  const native = registry.filter((e) => NATIVE_ECOSYSTEMS.has(e.ecosystem));

  // 构建清单汇总：crate → 解析版本、gradle 坐标 → 版本、pod 名
  const crates = new Map();
  const gradleDeps = new Map();
  const pods = new Set();
  for (const mod of modules) {
    if (mod.cargoToml !== undefined) {
      const { direct, rootFound } = cargoDirectDependencies(
        mod.cargoLock ?? "",
        cargoPackageName(mod.cargoToml),
      );
      if (!rootFound)
        errors.push(`${mod.name}：Cargo.lock 里找不到根包（lock 缺失或与 Cargo.toml 不同步）`);
      for (const [crate, versions] of direct) crates.set(crate, versions);
    }
    if (mod.gradle !== undefined) {
      const { deps, unparsed } = gradleDependencies(mod.gradle);
      for (const [coordinate, version] of deps) gradleDeps.set(coordinate, version);
      for (const line of unparsed) {
        errors.push(
          `${mod.name}：无法解析的 gradle 依赖声明 \`${line}\`（只认 "group:artifact:version" 字面量）`,
        );
      }
    }
    for (const pod of podDependencies(mod.podspec ?? "")) {
      if (!EXPO_MODULE_PODS.has(pod)) pods.add(pod);
    }
  }

  // 同一依赖只准一条登记
  const owner = new Map();
  for (const entry of native) {
    const keys = entry.ecosystem === "cargo" ? (entry.members ?? [entry.package]) : [entry.package];
    for (const key of keys) {
      const id = `${entry.ecosystem}:${key}`;
      if (owner.has(id)) errors.push(`\`${key}\`（${entry.ecosystem}）登记了两次`);
      owner.set(id, entry);
    }
  }

  // 1. 构建清单 → 登记
  for (const crate of crates.keys()) {
    if (!owner.has(`cargo:${crate}`)) errors.push(`cargo 直接依赖 \`${crate}\` 未登记`);
  }
  for (const coordinate of gradleDeps.keys()) {
    if (!owner.has(`gradle:${coordinate}`)) errors.push(`gradle 依赖 \`${coordinate}\` 未登记`);
  }
  for (const pod of pods) {
    if (!owner.has(`cocoapods:${pod}`)) errors.push(`CocoaPods 依赖 \`${pod}\` 未登记`);
  }

  // 2. 登记 → 构建清单（在场 + 版本线一致）
  for (const entry of native) {
    const line = versionLine(entry.version);
    let present = false;
    if (entry.ecosystem === "cargo") {
      for (const crate of entry.members ?? [entry.package]) {
        const versions = crates.get(crate);
        if (!versions) {
          errors.push(`\`${entry.package}\`：登记的 crate \`${crate}\` 已不是任何模块的直接依赖`);
          continue;
        }
        present = true;
        if (!line || !versions.some((v) => onLine(v, line))) {
          errors.push(
            `\`${entry.package}\`：登记版本线 ${entry.version} 与 Cargo.lock 的 \`${crate}\` ${versions.join(" / ") || "（缺）"} 不一致`,
          );
        }
      }
    } else if (entry.ecosystem === "gradle") {
      const declared = gradleDeps.get(entry.package);
      present = declared !== undefined;
      if (!present) errors.push(`\`${entry.package}\`：已不在任何 build.gradle 里`);
      else if (declared !== entry.version) {
        errors.push(
          `\`${entry.package}\`：登记版本 ${entry.version} 与 build.gradle 的 ${declared} 不一致`,
        );
      }
    } else if (entry.ecosystem === "cocoapods") {
      present = pods.has(entry.package);
      if (!present) errors.push(`\`${entry.package}\`：已不在任何 podspec 里`);
    } else {
      const declaredIn = [entry.declaredIn ?? []].flat();
      if (declaredIn.length === 0) {
        errors.push(`\`${entry.package}\`：build-tool 条目缺 declaredIn（钉版本的文件）`);
      }
      for (const rel of declaredIn) {
        const source = files[rel];
        if (source === undefined) {
          errors.push(`\`${entry.package}\`：declaredIn ${rel} 不存在`);
          continue;
        }
        // declaredIn 就是钉版本的文件：文件在 = 工具在构建链里，每一份都必须钉同一个版本
        present = true;
        if (!line || !mentionsVersion(source, line)) {
          errors.push(`\`${entry.package}\`：登记版本 ${entry.version} 不在 ${rel} 里`);
        }
      }
    }

    // 3. 在构建清单里 ⇒ 必须 admitted 且举证齐
    if (!present) continue;
    if ((entry.status ?? "admitted") !== "admitted") {
      errors.push(
        `\`${entry.package}\`：已进构建清单但仍是 ${entry.status}——判据 ①～⑤ 举证后改 admitted`,
      );
      continue;
    }
    const missing = EVIDENCE_KEYS.filter((k) => !String(entry.evidence?.[k] ?? "").trim());
    if (missing.length > 0) {
      errors.push(`\`${entry.package}\`：admitted 但 evidence 缺 ${missing.join(" / ")}`);
    }
    for (const k of ["sources", "reason", "reviewTrigger", "adr"]) {
      if (!String(entry[k] ?? "").trim()) errors.push(`\`${entry.package}\`：缺 ${k}`);
    }
    if (entry.tier !== 3) {
      errors.push(`\`${entry.package}\`：非 npm 依赖不在 Expo 矩阵内，tier 只能是 3`);
    }
  }
  return errors;
}

function readRepo(rel) {
  return readFileSync(path.join(REPO_ROOT, rel), "utf8");
}

/** apps/mobile/modules/* 下的原生构建清单。 */
function discoverModules() {
  const root = path.join(REPO_ROOT, MODULES_DIR);
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map(({ name }) => {
      const rel = (p) => `${MODULES_DIR}/${name}/${p}`;
      const read = (p) => (existsSync(path.join(REPO_ROOT, rel(p))) ? readRepo(rel(p)) : undefined);
      const iosDir = path.join(root, name, "ios");
      const podspecs = existsSync(iosDir)
        ? readdirSync(iosDir).filter((f) => f.endsWith(".podspec"))
        : [];
      return {
        name,
        cargoToml: read("rust/Cargo.toml"),
        cargoLock: read("rust/Cargo.lock"),
        gradle: read("android/build.gradle"),
        podspec: podspecs.map((f) => read(`ios/${f}`)).join("\n"),
      };
    });
}

function check() {
  const registry = parseJsonc(readRepo(REGISTRY));
  const files = {};
  for (const rel of registry.flatMap((e) => [e.declaredIn ?? []].flat())) {
    if (existsSync(path.join(REPO_ROOT, rel))) files[rel] = readRepo(rel);
  }
  const errors = audit({ registry, modules: discoverModules(), files });
  if (errors.length > 0) {
    console.error(`❌ mobile 原生依赖准入登记 ${errors.length} 处违规（${REGISTRY}）：\n`);
    for (const e of errors) console.error(`  · ${e}`);
    console.error(
      "\n修法：新引入的 crate / gradle / pod 依赖或构建工具先按 ADR-0126 决策 1 六判据举证，登记进上表" +
        "（ecosystem / version / evidence{newArch,prebuild,parity,maintenance,exit} / sources / reviewTrigger / adr）；" +
        "删依赖时同删登记；升版本时同改 version。schema 见表头注释，判据见 docs/adr/0126-*.md。",
    );
    process.exit(1);
  }
  const native = registry.filter((e) => NATIVE_ECOSYSTEMS.has(e.ecosystem));
  const reserved = native.filter((e) => (e.status ?? "admitted") !== "admitted").length;
  console.log(
    `✅ mobile 原生依赖准入登记一致（${native.length} 条非 npm 条目：admitted ${native.length - reserved}、reserved ${reserved}）`,
  );
}

function selfTest() {
  const evidence = Object.fromEntries(EVIDENCE_KEYS.map((k) => [k, "x"]));
  const base = (over = {}) => ({
    package: "k256",
    ecosystem: "cargo",
    version: "0.13",
    tier: 3,
    status: "admitted",
    evidence,
    sources: "https://crates.io/crates/k256",
    reason: "r",
    reviewTrigger: "t",
    adr: "ADR-0177",
    ...over,
  });
  const lockOf = (rootDeps, pkgs) =>
    `${pkgs.map(([n, v]) => `[[package]]\nname = "${n}"\nversion = "${v}"\n`).join("\n")}\n` +
    `[[package]]\nname = "x"\nversion = "0.1.0"\ndependencies = [\n${rootDeps.map((d) => ` "${d}",`).join("\n")}\n]\n`;
  const cargoToml = '[package]\nname = "x"\n\n[dependencies]\nk256 = { version = "0.13" }\n';
  const mod = (over = {}) => ({
    name: "m",
    cargoToml,
    cargoLock: lockOf(["k256"], [["k256", "0.13.4"]]),
    ...over,
  });
  const green = { registry: [base()], modules: [mod()], files: {} };
  const tool = (over) => base({ ecosystem: "build-tool", ...over });
  const cases = [
    { name: "一致即绿", input: green, expect: 0 },
    {
      name: "新增未登记 crate 必红（含 target 专属表：以 lock 根包为准）",
      input: {
        ...green,
        modules: [
          mod({
            cargoLock: lockOf(
              ["k256", "jni"],
              [
                ["k256", "0.13.4"],
                ["jni", "0.21.1"],
              ],
            ),
          }),
        ],
      },
      expect: 1,
    },
    {
      name: "登记版本线与锁文件漂移必红",
      input: { ...green, registry: [base({ version: "0.14" })] },
      expect: 1,
    },
    {
      name: "依赖删了登记还在必红",
      input: { ...green, modules: [mod({ cargoLock: lockOf([], []) })] },
      expect: 1,
    },
    { name: "lock 缺根包必红", input: { ...green, modules: [mod({ cargoLock: "" })] }, expect: 2 },
    {
      name: "在构建清单里仍 reserved 必红",
      input: { ...green, registry: [base({ status: "reserved" })] },
      expect: 1,
    },
    {
      name: "admitted 缺判据举证必红",
      input: { ...green, registry: [base({ evidence: { ...evidence, maintenance: "" } })] },
      expect: 1,
    },
    {
      name: "同一 crate 登记两次必红",
      input: { ...green, registry: [base(), base({ package: "k", members: ["k256"] })] },
      expect: 1,
    },
    {
      name: "members 把多个 crate 收成一条",
      input: {
        ...green,
        registry: [
          base({ package: "alloy", members: ["alloy-primitives", "alloy-eips"], version: "1.x" }),
        ],
        modules: [
          mod({
            cargoLock: lockOf(
              ["alloy-primitives", "alloy-eips"],
              [
                ["alloy-primitives", "1.4.1"],
                ["alloy-eips", "1.0.41"],
              ],
            ),
          }),
        ],
      },
      expect: 0,
    },
    {
      name: "同名多版本按根包实际解析的那个比对",
      input: {
        ...green,
        registry: [base({ package: "base64", version: "0.23" })],
        modules: [
          mod({
            cargoLock: lockOf(
              ["base64 0.22.1"],
              [
                ["base64", "0.22.1"],
                ["base64", "0.23.1"],
              ],
            ),
          }),
        ],
      },
      expect: 1,
    },
    {
      name: "gradle 版本漂移必红",
      input: {
        ...green,
        registry: [
          base(),
          base({ package: "net.java.dev.jna:jna", ecosystem: "gradle", version: "5.17.0@aar" }),
        ],
        modules: [
          mod({
            gradle: 'dependencies {\n  implementation "net.java.dev.jna:jna:5.18.0@aar"\n}\n',
          }),
        ],
      },
      expect: 1,
    },
    {
      name: "gradle 括号写法 / runtimeOnly 新增未登记必红",
      input: {
        ...green,
        modules: [
          mod({
            gradle: 'dependencies {\n  implementation("a:b:1.0")\n  runtimeOnly "c:d:2.0"\n}\n',
          }),
        ],
      },
      expect: 2,
    },
    {
      name: "gradle 版本目录等非字面量写法必红",
      input: {
        ...green,
        modules: [mod({ gradle: "dependencies {\n  implementation libs.okhttp\n}\n" })],
      },
      expect: 1,
    },
    {
      name: "podspec 新增 pod 未登记必红，ExpoModulesCore 归 npm 侧",
      input: {
        ...green,
        modules: [
          mod({
            podspec: "  s.dependency 'ExpoModulesCore'\n  s.dependency 'OpenSSL-Universal'\n",
          }),
        ],
      },
      expect: 1,
    },
    {
      name: "build-tool 任一 declaredIn 版本漂移必红",
      input: {
        ...green,
        registry: [
          base(),
          tool({ package: "cargo-ndk", version: "4.1.2", declaredIn: ["a.sh", "b.sh"] }),
        ],
        files: { "a.sh": "cargo-ndk --version 4.1.2", "b.sh": "cargo-ndk --version 4.2.0" },
      },
      expect: 1,
    },
    {
      name: "build-tool 版本按词边界匹配（1.99.1 ≠ 1.99.10）",
      input: {
        ...green,
        registry: [
          base(),
          tool({ package: "rust-toolchain", version: "1.99.1", declaredIn: "t.toml" }),
        ],
        files: { "t.toml": '[toolchain]\nchannel = "1.99.10"\n' },
      },
      expect: 1,
    },
    {
      name: "rust-toolchain 对 channel",
      input: {
        ...green,
        registry: [
          base(),
          tool({ package: "rust-toolchain", version: "1.99.1", declaredIn: "t.toml" }),
        ],
        files: { "t.toml": '[toolchain]\nchannel = "1.99.1"\n' },
      },
      expect: 0,
    },
    {
      name: "npm 条目不归本闸",
      input: {
        ...green,
        registry: [base(), { package: "sonner-native", tier: 3, status: "reserved" }],
      },
      expect: 0,
    },
  ];
  const parseCases = [
    [
      "字符串里的 // 不当注释、尾逗号可去",
      () => parseJsonc('[ // c\n {"a": "https://x"},\n]')[0].a === "https://x",
    ],
    [
      "字符串里的「, ]」不被去逗号",
      () => parseJsonc('["a, ]", /* c */ "b",]').join("|") === "a, ]|b",
    ],
    [
      "未闭合 /* 报错而不是死循环",
      () => {
        try {
          parseJsonc("[1, /* x");
          return false;
        } catch (e) {
          return e instanceof SyntaxError;
        }
      },
    ],
  ];
  let failed = 0;
  for (const { name, input, expect } of cases) {
    const got = audit(input);
    const ok = got.length === expect;
    if (!ok) failed++;
    console.log(
      `${ok ? "✅" : "❌"} ${name}${ok ? "" : ` — 期望 ${expect} 条，实得 ${got.length}：${got.join("；")}`}`,
    );
  }
  for (const [name, run] of parseCases) {
    const ok = run();
    if (!ok) failed++;
    console.log(`${ok ? "✅" : "❌"} JSONC：${name}`);
  }
  if (failed > 0) {
    console.error(`\n${failed} 条 self-test 失败`);
    process.exit(1);
  }
  console.log("\nself-test 全通过");
}

// 被 import（取 parseJsonc / audit）时不跑
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--self-test")) selfTest();
  else check();
}
