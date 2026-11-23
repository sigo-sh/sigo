#!/usr/bin/env node
// brand-residual-fixtures.mjs — 旧品牌名残留探针的捕获率红绿环（照 tracker-guard-fixtures 的模式）。
//
// 证明（对应 docs/adr/0304-brand-rename-to-sigla.md §5，严格模式）：
//   - 任一处旧名（任意大小写、内容或路径）→ 必红；删掉 → 绿；
//   - 白名单那一句 → 绿，且只能有恰好一处、只能在改名 ADR 里；
//   - 显式豁免（design/ 镜像、保留区）→ 绿，豁免之外的同文件旧名照样红；
//   - codemod 产物零残留：同一份输入跑 `renameBrand` 后探针变绿，再跑一遍无改动（幂等）。
//
// 每个 case 用独立临时 git 仓库（探针读的是 git 跟踪文件，临时仓库是最小忠实输入），
// 全程不碰真实工作树。fixtures 与探针脚本一样不写旧名字面量，用字符拼出。
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { renameBrand, WHITELIST_TEXT } from "./brand-rename.mjs";

const GUARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "brand-residual-guard.mjs");
const CODEMOD = path.join(path.dirname(fileURLToPath(import.meta.url)), "brand-rename.mjs");
const OLD_NAME = ["b", "e", "r", "t", "h"].join("");
const OLD_NAME_UPPER = OLD_NAME.toUpperCase();
const OLD_NAME_CASED = OLD_NAME[0].toUpperCase() + OLD_NAME.slice(1);
const ADR = "docs/adr/0304-brand-rename-to-sigla.md";

const checks = [];
const failures = [];
const record = (label, ok, detail) => {
  checks.push({ label, ok });
  if (ok) process.stdout.write(`✓ ${label}\n`);
  else failures.push(`${label} — ${detail}`);
};

const roots = [];
function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "brand-residual-fixture-"));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  // 真仓库里改名 ADR 恒在，且白名单句恰好一处（探针 fail-closed：ADR 缺失也红）。
  write(root, ADR, `历史说明：\n\n\`${WHITELIST_TEXT}\`\n`);
  return root;
}

function write(root, rel, content) {
  const absolute = path.join(root, rel);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
}

function addAll(root) {
  execFileSync("git", ["add", "-A"], { cwd: root });
}

function runGuard(root) {
  return spawnSync(process.execPath, [GUARD, `--root=${root}`], { cwd: root, encoding: "utf8" });
}

const outputOf = (result) => `${result.stdout ?? ""}${result.stderr ?? ""}`;

try {
  // ── case 1：干净仓库绿；任一大小写变体必红；删掉变绿 ─────────────────────
  const basic = makeRepo();
  write(basic, "docs/notes.md", "clean content\n");
  addAll(basic);
  const clean = runGuard(basic);
  record("零残留仓库必绿", clean.status === 0, outputOf(clean));

  for (const variant of [OLD_NAME, OLD_NAME_UPPER, OLD_NAME_CASED, `@${OLD_NAME}/uikit`]) {
    write(basic, "src/more.ts", `const x = "${variant}";\n`);
    addAll(basic);
    const red = runGuard(basic);
    record(
      `内容出现「${variant.replace(OLD_NAME, "<旧>").replace(OLD_NAME_UPPER, "<旧大写>").replace(OLD_NAME_CASED, "<旧首大写>")}」必红且点名文件`,
      red.status === 1 && outputOf(red).includes("src/more.ts"),
      outputOf(red),
    );
  }
  write(basic, "src/more.ts", "const x = 1;\n");
  addAll(basic);
  const removed = runGuard(basic);
  record("删掉残留后必绿", removed.status === 0, outputOf(removed));

  // ── case 2：路径名也是残留 ───────────────────────────────────────────────
  const paths = makeRepo();
  write(paths, `${OLD_NAME}-notes.md`, "clean content\n");
  addAll(paths);
  const pathRed = runGuard(paths);
  record(
    "路径含旧名必红",
    pathRed.status === 1 && outputOf(pathRed).includes(`${OLD_NAME}-notes.md`),
    outputOf(pathRed),
  );

  // ── case 3：白名单句 ─────────────────────────────────────────────────────
  const whitelisted = makeRepo();
  addAll(whitelisted);
  const whitelistGreen = runGuard(whitelisted);
  record("白名单那一句必绿", whitelistGreen.status === 0, outputOf(whitelistGreen));

  write(whitelisted, ADR, `历史说明：\n\n\`${WHITELIST_TEXT}\`\n\n\`${WHITELIST_TEXT}\`\n`);
  addAll(whitelisted);
  const duplicated = runGuard(whitelisted);
  record(
    "白名单句出现两处必红（唯一一句）",
    duplicated.status === 1 && outputOf(duplicated).includes("恰好一处"),
    outputOf(duplicated),
  );

  write(whitelisted, ADR, `历史说明：\n\n\`${WHITELIST_TEXT}\`\n\n另一处 ${OLD_NAME_CASED}\n`);
  addAll(whitelisted);
  const adrExtra = runGuard(whitelisted);
  record(
    "ADR 里白名单句之外的旧名必红",
    adrExtra.status === 1 && outputOf(adrExtra).includes(ADR),
    outputOf(adrExtra),
  );

  const misplaced = makeRepo();
  write(misplaced, "docs/notes.md", `\`${WHITELIST_TEXT}\`\n`);
  addAll(misplaced);
  const misplacedResult = runGuard(misplaced);
  record(
    "白名单句出现在 ADR 之外必红",
    misplacedResult.status === 1 && outputOf(misplacedResult).includes("docs/notes.md"),
    outputOf(misplacedResult),
  );

  // ── case 4：显式豁免 ─────────────────────────────────────────────────────
  const exempt = makeRepo();
  write(exempt, `design/project/ds/${OLD_NAME}/README.md`, `# ${OLD_NAME_CASED} Design\n`);
  write(
    exempt,
    "docs/links.md",
    `见 design/project/ds/${OLD_NAME}/README.md 与 https://github.com/${OLD_NAME}lab/${OLD_NAME}/issues/7\n` +
      `<x-import component-from-global-scope="${OLD_NAME_CASED}.Button">\n`,
  );
  addAll(exempt);
  const exemptGreen = runGuard(exempt);
  record(
    "design/ 镜像与保留区（镜像路径 / DS 命名空间 / GitHub 仓库）必绿",
    exemptGreen.status === 0,
    outputOf(exemptGreen),
  );

  write(
    exempt,
    "docs/links.md",
    `见 design/project/ds/${OLD_NAME}/README.md，另有 ${OLD_NAME_CASED} 文案\n`,
  );
  addAll(exempt);
  const exemptRed = runGuard(exempt);
  record(
    "同文件保留区之外的旧名照样红",
    exemptRed.status === 1 && outputOf(exemptRed).includes("docs/links.md（1 处）"),
    outputOf(exemptRed),
  );

  // ── case 5：codemod 产物零残留且幂等 ─────────────────────────────────────
  const sample =
    `import { x } from "@${OLD_NAME}/uikit";\n` +
    `const ENV = process.env.${OLD_NAME_UPPER}_ENV; // ${OLD_NAME_UPPER}-2420\n` +
    `class ${OLD_NAME_CASED}KeyVault {}\n` +
    `const pages = "https://${OLD_NAME}-pages.${OLD_NAME}.pro/p/1";\n` +
    `const id = "grp_01K${OLD_NAME_UPPER}0000000000000000AA";\n` +
    "const next = () => `01J" +
    OLD_NAME_UPPER +
    "2134${n}`;\n" +
    `// design/project/ds/${OLD_NAME}/tokens.css\n`;
  const renamed = renameBrand(sample);
  record(
    "codemod 映射：Pages 域名非机械、ULID 夹具保持 Crockford 合法、镜像路径保留",
    renamed.includes("https://pages.sigla.pro/p/1") &&
      renamed.includes("grp_01KS1G1A0000000000000000AA") &&
      renamed.includes("`01JS1G1A2134${n}`") &&
      renamed.includes(`design/project/ds/${OLD_NAME}/tokens.css`) &&
      renamed.includes("@sigla/uikit") &&
      renamed.includes("SIGLA_ENV") &&
      renamed.includes("SIGLA-2420") &&
      renamed.includes("SiglaKeyVault"),
    renamed,
  );
  record("codemod 幂等：二次运行无改动", renameBrand(renamed) === renamed, renameBrand(renamed));
  const codemodRepo = makeRepo();
  write(codemodRepo, "src/sample.ts", renamed);
  addAll(codemodRepo);
  const codemodGreen = runGuard(codemodRepo);
  record("codemod 产物过探针必绿", codemodGreen.status === 0, outputOf(codemodGreen));

  // ── case 6：新老目录并存时逐文件搬，不留旧名空壳，未跟踪产物跟着走 ──────────────
  const pathRepo = makeRepo();
  const legacyModule = `modules/${OLD_NAME}-vault`;
  write(pathRepo, `${legacyModule}/ios/Vault.swift`, "// tracked\n");
  write(pathRepo, `${legacyModule}/src/deep/index.ts`, "export {};\n");
  addAll(pathRepo);
  // 未跟踪构建产物：一份只在旧目录里，一份目标目录里已有（旧分支残留的新目录）
  write(pathRepo, `${legacyModule}/rust/target/cache.bin`, "build\n");
  write(pathRepo, "modules/sigla-vault/android/build/out.bin", "build\n");
  const codemodRun = spawnSync(process.execPath, [CODEMOD], { cwd: pathRepo, encoding: "utf8" });
  record(
    "codemod 搬路径：并存目录逐文件搬后不留旧名空壳，未跟踪产物跟着走",
    codemodRun.status === 0 &&
      !fs.existsSync(path.join(pathRepo, legacyModule)) &&
      fs.existsSync(path.join(pathRepo, "modules/sigla-vault/ios/Vault.swift")) &&
      fs.existsSync(path.join(pathRepo, "modules/sigla-vault/src/deep/index.ts")) &&
      fs.existsSync(path.join(pathRepo, "modules/sigla-vault/rust/target/cache.bin")),
    `${outputOf(codemodRun)}\n${execFileSync("find", ["modules"], { cwd: pathRepo, encoding: "utf8" })}`,
  );
} finally {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\n❌ 旧名残留探针捕获率异常（${failures.length}/${checks.length} 项失败）：\n`);
  for (const failure of failures) console.error(`  ${failure}`);
  console.error("\n探针「指着东西」不等于「咬得动」：规则改动后必须让本自测重新变绿。");
  process.exit(1);
}
process.stdout.write(
  `\n✅ 旧名残留探针捕获率 OK：${checks.length}/${checks.length} 项（残留红 / 白名单绿 / 豁免绿 / codemod 幂等）。\n`,
);
