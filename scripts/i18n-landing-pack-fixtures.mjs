#!/usr/bin/env node
// i18n-landing-pack-fixtures.mjs
// `i18n-landing-pack.mjs` 的自检：把每一类失效各造一个坏样本，证明闸**会**红。
//
// 为什么必须有这份：闸的全部断言都长在「读产物、比对、exit 1」这条路上，
// 而一个解析写错、把 landing message 集合读成空集的闸，在干净树上同样打印绿。
// 绿色本身不是证据，「钉的东西一坏就红」才是。
//
// 坏样本全部搭在临时目录里（`SIGLA_LANDING_PACK_ROOT` 换根），不碰仓库真 catalog 与真资产。
//
// 用法：node scripts/i18n-landing-pack-fixtures.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const GATE = join(repoRoot, "scripts/i18n-landing-pack.mjs");

/** 最小 landing 内容包：一条普通文案 + 一条带 rich-text 占位符的文案。 */
const SOURCE_PO = `#: apps/web/src/pages/landing/LandingHero.tsx:58
msgid "Trade everything."
msgstr "Trade everything."

#: apps/web/src/pages/landing/LandingClosing.tsx:28
msgid "Ready to take <0>a side?</0>"
msgstr "Ready to take <0>a side?</0>"

#: apps/web/src/pages/trade/OrderTicket.tsx:12
msgid "Not a landing message"
msgstr "Not a landing message"
`;

const TARGET_PO = `#: apps/web/src/pages/landing/LandingHero.tsx:58
msgid "Trade everything."
msgstr "交易一切。"

#: apps/web/src/pages/landing/LandingClosing.tsx:28
msgid "Ready to take <0>a side?</0>"
msgstr "准备好<0>选择立场了吗？</0>"
`;

/** 1200x630 的合规 PNG（只有 IHDR 会被读到，像素数据无所谓）。 */
function png(width, height) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write("IHDR", 4, "latin1");
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  return Buffer.concat([signature, ihdr]);
}

/** 搭一棵可被闸读的假仓库树；`mutate` 负责把它改坏。 */
function buildTree(mutate) {
  const root = mkdtempSync(join(tmpdir(), "landing-pack-"));
  const tree = {
    root,
    sourcePo: join(root, "packages/i18n-catalog/locales/en-US/messages.po"),
    targetPo: join(root, "packages/i18n-catalog/locales/zh-CN/messages.po"),
    sourceOg: join(root, "apps/web/public/og-image.png"),
    targetOg: join(root, "apps/web/public/og-image-zh-CN.png"),
  };
  for (const file of Object.values(tree)) {
    if (file !== root) mkdirSync(dirname(file), { recursive: true });
  }
  writeFileSync(tree.sourcePo, SOURCE_PO);
  writeFileSync(tree.targetPo, TARGET_PO);
  writeFileSync(tree.sourceOg, png(1200, 630));
  writeFileSync(tree.targetOg, png(1200, 630));
  mutate?.(tree);
  return tree;
}

function runGate(root) {
  execFileSync("node", [GATE], {
    cwd: repoRoot,
    env: { ...process.env, SIGLA_LANDING_PACK_ROOT: root },
    stdio: "pipe",
  });
}

let failures = 0;

function scenario(label, expect, mutate) {
  const tree = buildTree(mutate);
  let threw = false;
  try {
    runGate(tree.root);
  } catch {
    threw = true;
  } finally {
    rmSync(tree.root, { recursive: true, force: true });
  }
  const ok = expect === "red" ? threw : !threw;
  if (ok) {
    process.stdout.write(`  ok ${label}\n`);
  } else {
    failures += 1;
    process.stdout.write(
      `  FAIL ${label} —— 期望${expect === "red" ? "报红" : "放行"}，实际${threw ? "报红" : "放行"}\n`,
    );
  }
}

process.stdout.write("i18n-landing-pack 自检\n");

scenario("完整内容包放行", "green");

scenario("译文为空报红", "red", (tree) =>
  writeFileSync(tree.targetPo, TARGET_PO.replace('msgstr "交易一切。"', 'msgstr ""')),
);

scenario("landing 新增文案未进目标 catalog 报红", "red", (tree) =>
  writeFileSync(
    tree.sourcePo,
    `${SOURCE_PO}\n#: apps/web/src/pages/landing/LandingFooter.tsx:11\nmsgid "Brand new landing copy"\nmsgstr "Brand new landing copy"\n`,
  ),
);

scenario("rich-text 占位符丢失报红", "red", (tree) =>
  writeFileSync(
    tree.targetPo,
    TARGET_PO.replace('msgstr "准备好<0>选择立场了吗？</0>"', 'msgstr "准备好选择立场了吗？"'),
  ),
);

scenario("占位符被改名报红", "red", (tree) =>
  writeFileSync(
    tree.targetPo,
    TARGET_PO.replace(
      'msgstr "准备好<0>选择立场了吗？</0>"',
      'msgstr "准备好<1>选择立场了吗？</1>"',
    ),
  ),
);

scenario("locale-specific OG 资产缺失报红", "red", (tree) =>
  rmSync(tree.targetOg, { force: true }),
);

scenario("OG 资产尺寸不是 1200x630 报红", "red", (tree) =>
  writeFileSync(tree.targetOg, png(1200, 628)),
);

scenario("OG 资产不是 PNG 报红", "red", (tree) =>
  writeFileSync(tree.targetOg, Buffer.from("not a png")),
);

if (failures > 0) {
  process.stderr.write(`\nx 自检失败 ${failures} 项：闸没能钉住它声称钉住的东西\n`);
  process.exit(1);
}

process.stdout.write("OK i18n-landing-pack 自检全通过\n");
