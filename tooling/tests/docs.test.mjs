import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { cwd } from "node:process";

import { test } from "vitest";

const root = cwd();

// 只检查仍在工作区的已跟踪 Markdown。删除尚未暂存时旧路径仍在索引里，按 `git diff --diff-filter=D`
// 精确排除这一种；其它读不到的文件让测试报错，免得改名失配被静默跳过。也不纳入其他会话的未跟踪草稿。
const trackedMarkdown = execFileSync("git", ["ls-files", "-z", "--", "*.md"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\0")
  .filter(Boolean);
const deletedMarkdown = new Set(
  execFileSync("git", ["diff", "--name-only", "--diff-filter=D", "-z", "--", "*.md"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean),
);
const markdownFiles = trackedMarkdown.filter((file) => !deletedMarkdown.has(file));

const external = /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i;

// 去掉围栏代码块和行内代码，代码里的方括号不是链接。
function proseOf(text) {
  return text.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "").replace(/`[^`\n]*`/g, "");
}

export function brokenLinks(file, text) {
  const broken = [];
  for (const match of proseOf(text).matchAll(/\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g)) {
    const target = match[1];
    if (external.test(target)) continue;
    // 去掉锚点、查询和编辑器行号后缀（`file.ts:42`）。
    const path = decodeURIComponent(target.replace(/[#?].*$/, "").replace(/:\d+(?:-\d+)?$/, ""));
    if (!path) continue;
    const absolute = path.startsWith("/") ? join(root, path) : resolve(root, dirname(file), path);
    if (!existsSync(absolute)) broken.push(`${file} → ${target}`);
  }
  return broken;
}

test("Markdown 里的相对链接都指向存在的文件", () => {
  const broken = markdownFiles.flatMap((file) =>
    brokenLinks(file, readFileSync(join(root, file), "utf8")),
  );
  assert.deepEqual(broken, []);
});

test("链接检查跳过代码、外链和锚点，识别行号后缀", () => {
  const sample = [
    "[外链](https://example.com) [锚点](#x) [邮件](mailto:a@b.c)",
    "`[行内](missing-inline.md)`",
    "```md\n[围栏](missing-fence.md)\n```",
    "[行号](AGENTS.md:3) [坏](missing.md)",
  ].join("\n");
  assert.deepEqual(brokenLinks("README.md", sample), ["README.md → missing.md"]);
});

test("ADR 文件名为 NNNN-slug.md 且编号不重复", () => {
  const names = readdirSync(join(root, "docs/adr")).filter((name) => name.endsWith(".md"));
  const malformed = names.filter((name) => !/^\d{4}-[a-z0-9-]+\.md$/.test(name));
  assert.deepEqual(malformed, []);
  const seen = new Map();
  const duplicates = [];
  for (const name of names) {
    const number = name.slice(0, 4);
    if (seen.has(number)) duplicates.push(`${seen.get(number)} / ${name}`);
    seen.set(number, name);
  }
  assert.deepEqual(duplicates, []);
});
