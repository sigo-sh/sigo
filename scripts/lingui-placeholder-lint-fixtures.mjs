#!/usr/bin/env node
// Lingui 占位 + locale SEO head 的捕获率红绿环（SIGLA-1533）。
//
// Lingui 具名占位写成 `${ph({ name })}`（ph() 返回 string），两条 type-aware 规则在真实配置 + 真实类型下
// 对它不报；裸对象 `${{ name }}` 由 lingui-ph-placeholder/prefer-ph 报（规则自身的红绿环见
// scripts/lingui-ph-placeholder-fixtures.mjs）。两条 type-aware 规则对下面这些必须仍咬得住：
//   - 普通 `` `${payload}` ``
//   - 对象占位出现在 Lingui 调用之外（含本地同名 msg，不是 @lingui import）
//   - msg() 的 message 里插的是变量对象，或多键对象（macro 不会抽走，运行时会变成 [object Object]）
//   - msg() 的 comment 槽（不是 message）
// 同时 locale 路由里的中文 head 不再报 CJK，但同文件裸 <button> 与路由外的中文照样报。
//
// 样本落在真实 tsconfig include 下（type-aware 规则要挂上 Program），finally 清理。
// 用法：node scripts/lingui-placeholder-lint-fixtures.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ESLINT = path.join(ROOT, "node_modules/eslint/bin/eslint.js");

const GOOD = path.join(ROOT, "apps/web/src/platform/__linguiPlaceholderGood.ts");
const BAD = path.join(ROOT, "apps/web/src/platform/__linguiPlaceholderBad.ts");
const SEO_PAGE = path.join(ROOT, "apps/web/src/platform/__localeSeoOutside.ts");
const SEO_ROUTE = path.join(ROOT, "apps/web/src/routes/$locale/__localeSeoInside.tsx");

const TEMPLATE_RULES = new Set([
  "@typescript-eslint/restrict-template-expressions",
  "@typescript-eslint/no-base-to-string",
]);

const failures = [];

function record(label, ok, detail) {
  const mark = ok ? "✓" : "✗";
  console.log(`${mark} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(`${label} — ${detail}`);
}

function lint(files) {
  let out = "";
  try {
    out = execFileSync(
      process.execPath,
      [ESLINT, "--no-warn-ignored", "--quiet", "--format", "json", ...files],
      {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --max-old-space-size=8192`.trim(),
        },
        maxBuffer: 64 * 1024 * 1024,
      },
    );
  } catch (error) {
    out = error.stdout ?? "";
    if (!out) {
      throw new Error(`eslint 没有 JSON 输出：${error.stderr ?? error.message}`);
    }
  }
  const byFile = new Map();
  for (const file of JSON.parse(out || "[]")) byFile.set(file.filePath, file.messages);
  return byFile;
}

function messages(byFile, file) {
  return byFile.get(file) ?? byFile.get(path.resolve(file)) ?? [];
}

function hasRule(list, ruleId) {
  return list.some((message) => message.ruleId === ruleId);
}

function hasText(list, text) {
  return list.some((message) => message.message?.includes(text));
}

const goodSource = `import { defineMessage, msg as format, ph } from "@lingui/core/macro";

const name = "Ada";
const count = 2;

export const greeting = format({ message: \`Hello \${ph({ name })}\` });
export const namedValue = format({ message: \`Hi \${ph({ name: name.trim() })}\` });
export const branched = format({
  message: count > 1 ? \`\${ph({ count })} items\` : \`one \${ph({ name })}\`,
});
export const defined = defineMessage({ message: \`Defined \${ph({ name })}\` });
export const legacyObject = format({ message: \`Legacy \${{ name }}\` });
`;

const badSource = `import { msg } from "@lingui/core/macro";

const payload = { secret: "x" };
const name = "Ada";

function describe(descriptor: { message: string }): string {
  return descriptor.message;
}

export const leaked = \`leak \${payload}\`;
export const objectOutside = \`Hello \${{ name }}\`;
export const spoofed = describe({ message: \`Hello \${{ name }}\` });
export const leakedInside = msg({ message: \`leak \${payload}\` });
export const multiKey = msg({ message: \`Hello \${{ name, extra: name }}\` });
export const commentSlot = msg({ message: "Hello", comment: \`note \${{ name }}\` });
`;

const seoPageSource = `export const title = "质押";
`;

const seoRouteSource = `export function LocaleSeoFixture(): string {
  const title = "质押";
  return title;
}

export function RawButton() {
  return <button type="button">Trade</button>;
}
`;

const files = [
  [GOOD, goodSource],
  [BAD, badSource],
  [SEO_PAGE, seoPageSource],
  [SEO_ROUTE, seoRouteSource],
];

try {
  for (const [file, source] of files) fs.writeFileSync(file, source);

  const byFile = lint(files.map(([file]) => file));
  const good = messages(byFile, GOOD);
  const bad = messages(byFile, BAD);
  const seoPage = messages(byFile, SEO_PAGE);
  const seoRoute = messages(byFile, SEO_ROUTE);

  const goodText = fs.readFileSync(GOOD, "utf8").split("\n");
  const legacyLine = goodText.findIndex((text) => text.includes("legacyObject")) + 1;
  const goodHits = good.filter(
    (message) => TEMPLATE_RULES.has(message.ruleId) && message.line !== legacyLine,
  );
  record(
    "Lingui ph() 占位不报 restrict-template / no-base-to-string",
    goodHits.length === 0,
    goodHits.map((message) => `${message.line}:${message.ruleId}`).join(", ") || "0 命中",
  );
  const legacyHit = good.some(
    (message) =>
      message.line === legacyLine && message.ruleId === "lingui-ph-placeholder/prefer-ph",
  );
  record(
    "Lingui 裸对象占位报 lingui-ph-placeholder/prefer-ph",
    legacyHit,
    legacyHit ? `L${legacyLine}` : `L${legacyLine} 未命中`,
  );

  for (const ruleId of TEMPLATE_RULES) {
    record(
      `非 Lingui 模板仍报 ${ruleId}`,
      hasRule(bad, ruleId),
      hasRule(bad, ruleId) ? "命中" : "未命中",
    );
  }

  const badLines = new Map(bad.map((message) => [message.line, message.ruleId]));
  // badSource 行号：leaked=10, objectOutside=11, spoofed=12, leakedInside=13, multiKey=14, commentSlot=15
  // （写文件后以实际命中的行集合断言「这几类都红」，不把行号写死到会随空行漂移。）
  const badKinds = [
    ["普通 ${payload}", "leak ${payload}"],
    ["调用外的 ${{ name }}", "objectOutside"],
    ["本地同名函数不是 Lingui", "spoofed"],
    ["msg message 里的变量对象", "leakedInside"],
    ["msg message 里的多键对象", "multiKey"],
    ["msg comment 槽里的对象占位", "commentSlot"],
  ];
  const badText = fs.readFileSync(BAD, "utf8").split("\n");
  for (const [label, needle] of badKinds) {
    const line = badText.findIndex((text) => text.includes(needle)) + 1;
    const hits = bad.filter(
      (message) => message.line === line && TEMPLATE_RULES.has(message.ruleId),
    );
    record(
      `${label} 报错`,
      hits.length > 0,
      hits.length
        ? `L${line}`
        : `L${line} 未命中（${[...badLines.entries()].map(([n, id]) => `${n}:${id}`).join(", ") || "无"}）`,
    );
  }

  record(
    "路由外中文仍报 CJK",
    hasText(seoPage, "禁硬编码中文"),
    seoPage.map((message) => message.message).join(" | ") || "无消息",
  );
  record(
    "$locale 路由中文 head 不报 CJK",
    !hasText(seoRoute, "禁硬编码中文"),
    seoRoute
      .filter((message) => message.message?.includes("中文"))
      .map((message) => message.message)
      .join(" | ") || "无 CJK 消息",
  );
  record(
    "$locale 路由裸 <button> 仍报",
    hasText(seoRoute, "禁手写原生 <button>"),
    seoRoute.map((message) => message.ruleId).join(", ") || "无消息",
  );
} finally {
  for (const [file] of files) fs.rmSync(file, { force: true });
}

if (failures.length > 0) {
  console.error(`\n✗ ${failures.length} 项未通过`);
  process.exit(1);
}
console.log("\n✓ Lingui 占位与 locale SEO 豁免红绿环通过");
